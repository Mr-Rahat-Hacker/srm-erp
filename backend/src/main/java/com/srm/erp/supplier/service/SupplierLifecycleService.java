package com.srm.erp.supplier.service;

import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

import java.util.UUID;

import static org.springframework.http.HttpStatus.CONFLICT;
import static org.springframework.http.HttpStatus.NOT_FOUND;

@Service
public class SupplierLifecycleService {
    private final JdbcTemplate jdbc;

    public SupplierLifecycleService(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    @Transactional
    public LifecycleResult submit(UUID supplierId, UUID actorId) {
        String current = currentStatus(supplierId);
        if (!"DRAFT".equals(current) && !"CORRECTION_REQUIRED".equals(current)) {
            throw new ResponseStatusException(CONFLICT, "Only draft or correction-required suppliers can be submitted");
        }
        return transition(supplierId, actorId, current, "SUBMITTED", "SUPPLIER_SUBMITTED", null, "SRM_ADMIN");
    }

    @Transactional
    public LifecycleResult submitForSupplierUser(UUID supplierId, UUID actorId) {
        Boolean member = jdbc.queryForObject("""
                SELECT EXISTS (
                    SELECT 1 FROM srm.supplier_user_membership
                    WHERE supplier_id = ? AND user_id = ? AND membership_status = 'ACTIVE')
                """, Boolean.class, supplierId, actorId);
        if (!Boolean.TRUE.equals(member)) {
            throw new ResponseStatusException(NOT_FOUND, "Supplier not found");
        }
        String current = currentStatus(supplierId);
        if (!"DRAFT".equals(current) && !"CORRECTION_REQUIRED".equals(current)) {
            throw new ResponseStatusException(CONFLICT, "Only draft or correction-required suppliers can be submitted");
        }
        return transition(supplierId, actorId, current, "SUBMITTED", "SUPPLIER_SUBMITTED", null, "SUPPLIER_USER");
    }

    @Transactional
    public LifecycleResult startReview(UUID supplierId, UUID actorId) {
        String current = currentStatus(supplierId);
        if (!"SUBMITTED".equals(current)) {
            throw new ResponseStatusException(CONFLICT, "Only submitted suppliers can enter review");
        }
        return transition(supplierId, actorId, current, "UNDER_REVIEW", "REVIEW_STARTED", null, "SUPPLIER_VERIFIER");
    }

    @Transactional
    public LifecycleResult decide(UUID supplierId, UUID actorId, String decision, String remarks) {
        String current = currentStatus(supplierId);
        if (!"UNDER_REVIEW".equals(current)) {
            throw new ResponseStatusException(CONFLICT, "Supplier must be under review before a decision");
        }
        String next = switch (decision.trim().toUpperCase()) {
            case "APPROVE" -> "APPROVED";
            case "RETURN" -> "CORRECTION_REQUIRED";
            case "REJECT" -> "REJECTED";
            default -> throw new ResponseStatusException(org.springframework.http.HttpStatus.BAD_REQUEST,
                    "Decision must be APPROVE, RETURN or REJECT");
        };
        if (("RETURN".equalsIgnoreCase(decision) || "REJECT".equalsIgnoreCase(decision))
                && (remarks == null || remarks.isBlank())) {
            throw new ResponseStatusException(org.springframework.http.HttpStatus.BAD_REQUEST,
                    "Remarks are required for return or rejection");
        }
        jdbc.update("""
                INSERT INTO srm.supplier_review
                    (supplier_id, reviewer_user_id, review_stage, decision, remarks)
                VALUES (?, ?, 'QUALIFICATION', ?, ?)
                """, supplierId, actorId, decision.trim().toUpperCase(), remarks);
        return transition(supplierId, actorId, current, next, "SUPPLIER_" + next,
                remarks, "SUPPLIER_VERIFIER");
    }

    private String currentStatus(UUID supplierId) {
        var statuses = jdbc.query("SELECT lifecycle_status FROM srm.supplier_organization WHERE supplier_id = ?",
                (rs, row) -> rs.getString(1), supplierId);
        if (statuses.isEmpty()) throw new ResponseStatusException(NOT_FOUND, "Supplier not found");
        return statuses.getFirst();
    }

    private LifecycleResult transition(UUID supplierId, UUID actorId, String oldStatus,
                                        String newStatus, String action, String reason, String actorType) {
        int updated = jdbc.update("""
                UPDATE srm.supplier_organization SET lifecycle_status = ?, updated_at = now()
                WHERE supplier_id = ? AND lifecycle_status = ?
                """, newStatus, supplierId, oldStatus);
        if (updated != 1) throw new ResponseStatusException(CONFLICT, "Supplier status changed; refresh and retry");
        jdbc.update("""
                INSERT INTO srm.supplier_status_history
                    (supplier_id, old_status, new_status, changed_by, reason)
                VALUES (?, ?, ?, ?, ?)
                """, supplierId, oldStatus, newStatus, actorId, reason);
        jdbc.update("""
                INSERT INTO srm.audit_event
                    (actor_user_id, actor_type, action_code, entity_type, entity_id, supplier_id,
                     outcome, reason, changed_fields)
                VALUES (?, ?, ?, 'SUPPLIER', ?, ?, 'SUCCESS', ?, 
                        jsonb_build_object('lifecycle_status', jsonb_build_object('old', ?, 'new', ?)))
                """, actorId, actorType, action, supplierId, supplierId, reason, oldStatus, newStatus);
        if ("SUBMITTED".equals(newStatus)) {
            jdbc.update("""
                    INSERT INTO srm.notification
                        (recipient_user_id, event_type, channel, delivery_status, title, body, target_path)
                    SELECT u.user_id, 'SUPPLIER_REVIEW_REQUIRED', channels.channel, 'QUEUED',
                           'Supplier profile needs review',
                           s.legal_name || ' submitted a profile for verification.',
                           '/suppliers'
                    FROM srm.app_user u
                    JOIN srm.user_role ur ON ur.user_id = u.user_id
                    JOIN srm.role r ON r.role_id = ur.role_id
                    JOIN srm.supplier_organization s ON s.supplier_id = ?
                    CROSS JOIN (VALUES ('IN_APP'), ('EMAIL')) AS channels(channel)
                    WHERE u.account_status = 'ACTIVE' AND r.role_code = 'SUPPLIER_VERIFIER'
                    """, supplierId);
        } else {
            jdbc.update("""
                    INSERT INTO srm.notification
                        (recipient_user_id, event_type, channel, delivery_status, title, body, target_path)
                    SELECT m.user_id, 'SUPPLIER_STATUS_UPDATED', channels.channel, 'QUEUED',
                           'Supplier registration update',
                           'Your supplier profile status is now ' || ? || '.'
                           || CASE WHEN CAST(? AS text) IS NULL THEN '' ELSE ' ' || ? END,
                           '/dashboard'
                    FROM srm.supplier_user_membership m
                    CROSS JOIN (VALUES ('IN_APP'), ('EMAIL')) AS channels(channel)
                    WHERE m.supplier_id = ? AND m.membership_status = 'ACTIVE'
                    """, newStatus, reason, reason, supplierId);
        }
        return new LifecycleResult(supplierId, oldStatus, newStatus, action);
    }

    public record LifecycleResult(UUID supplierId, String previousStatus, String currentStatus, String action) {}
}
