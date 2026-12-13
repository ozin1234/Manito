package kr.kroad;

import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;

@Repository
class ReportRepository {
    private final JdbcTemplate jdbc;

    ReportRepository(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    void create(UUID id, UUID receipt, String category, String title, byte[] photo, Double lat, Double lon) {
        jdbc.update("INSERT INTO report(id,receipt,category,title,status) VALUES(?,?,?,?,'RECEIVED')",
                id, receipt, category, title);
        jdbc.update("INSERT INTO report_photo(report_id,image_bytes) VALUES(?,?)", id, photo);
        if (lat != null) {
            jdbc.update("INSERT INTO report_location VALUES(?,?,?)", id, lat, lon);
        }
        addEvent(id, 0, "RECEIVED", lat == null ? "접수 완료 · 위치 확인 필요" : "접수 완료");
    }

    List<Map<String, Object>> departments() {
        return jdbc.queryForList("SELECT id, name FROM department ORDER BY id");
    }

    boolean hasDepartment(long department) {
        return jdbc.queryForObject("SELECT COUNT(*) FROM department WHERE id=?", Integer.class, department) > 0;
    }

    List<Map<String, Object>> incoming() {
        return jdbc.queryForList("""
                SELECT r.id, r.title, r.category, r.status, r.department_id, r.revision, l.latitude, l.longitude
                FROM report r LEFT JOIN report_location l ON l.report_id=r.id
                ORDER BY r.created_at DESC, r.id LIMIT 100
                """);
    }

    List<Map<String, Object>> citizenReport(UUID receipt) {
        return jdbc.queryForList("""
                SELECT r.id, r.title, r.category, r.status, d.name AS department,
                    CASE WHEN l.report_id IS NULL THEN 'NEEDS_LOCATION' ELSE 'KNOWN' END AS location_status
                FROM report r LEFT JOIN department d ON d.id=r.department_id
                    LEFT JOIN report_location l ON l.report_id=r.id WHERE r.receipt=?
                """, receipt);
    }

    List<Map<String, Object>> timeline(UUID id) {
        return jdbc.queryForList("""
                SELECT status, citizen_message, created_at FROM case_event
                WHERE report_id=? ORDER BY revision
                """, id);
    }

    List<Map<String, Object>> find(UUID id) {
        return jdbc.queryForList("SELECT status, department_id, revision FROM report WHERE id=?", id);
    }

    byte[] photo(UUID id) {
        return jdbc.query("SELECT image_bytes FROM report_photo WHERE report_id=?",
                rs -> rs.next() ? rs.getBytes(1) : null, id);
    }

    boolean update(UUID id, int revision, String status, Long department) {
        return jdbc.update("""
                UPDATE report SET status=?, department_id=?, revision=revision+1 WHERE id=? AND revision=?
                """, status, department, id, revision) == 1;
    }

    void addEvent(UUID id, int revision, String status, String message) {
        jdbc.update("INSERT INTO case_event(report_id,revision,status,citizen_message) VALUES(?,?,?,?)",
                id, revision, status, message);
    }
}
