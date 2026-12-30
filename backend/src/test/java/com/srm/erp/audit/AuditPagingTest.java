package com.srm.erp.audit;

import com.srm.erp.audit.api.AuditSearchController;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

import java.util.List;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.*;

@SpringBootTest
@Transactional
class AuditPagingTest {
    @Autowired JdbcTemplate jdbc;
    @Autowired AuditSearchController controller;

    @Test
    void pagesRemainScopedAndStableAsSearchesAreLogged() {
        UUID buyer = UUID.randomUUID();
        jdbc.update("""
                INSERT INTO srm.app_user (user_id, email, password_hash, full_name, account_status)
                VALUES (?, ?, 'unused', 'Audit Buyer', 'ACTIVE')
                """, buyer, buyer + "@example.test");
        jdbc.update("""
                INSERT INTO srm.audit_event (actor_user_id, actor_type, action_code, entity_type, outcome, occurred_at)
                VALUES (?, 'USER', 'FIRST', 'RFQ', 'SUCCESS', now() - interval '1 minute'),
                       (?, 'USER', 'SECOND', 'RFQ', 'SUCCESS', now() - interval '2 minutes'),
                       (NULL, 'SYSTEM', 'HIDDEN', 'RFQ', 'SUCCESS', now() - interval '30 seconds')
                """, buyer, buyer);
        SecurityContextHolder.getContext().setAuthentication(new UsernamePasswordAuthenticationToken(
                buyer.toString(), null, List.of(new SimpleGrantedAuthority("ROLE_PROCUREMENT_BUYER"))));
        try {
            var first = controller.searchPage(null, null, null, null, null, null, 0, 1);
            assertEquals(2, first.data().totalElements());
            assertEquals("FIRST", first.data().items().get(0).actionCode());
            var second = controller.searchPage(null, null, null, null, null, first.data().cutoff(), 1, 1);
            assertEquals(2, second.data().totalPages());
            assertEquals("SECOND", second.data().items().get(0).actionCode());
            assertThrows(ResponseStatusException.class,
                    () -> controller.searchPage(null, null, null, null, null, null, -1, 1));
        } finally {
            SecurityContextHolder.clearContext();
        }
    }
}
