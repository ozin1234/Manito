package kr.kroad;

import java.awt.image.BufferedImage;
import java.io.ByteArrayOutputStream;
import java.util.UUID;
import javax.imageio.ImageIO;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.test.web.servlet.MockMvc;

import static org.junit.jupiter.api.Assertions.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

@SpringBootTest(properties = {"spring.datasource.url=jdbc:h2:mem:kroadtest;DB_CLOSE_DELAY=-1", "kroad.admin-key=test-key"})
@AutoConfigureMockMvc
class IntakeTest {
    @Autowired MockMvc web;
    @Autowired ObjectMapper json;
    @Autowired JdbcTemplate jdbc;

    @Test
    void citizenAndStaffCompleteTheSameReport() throws Exception {
        String receipt = submit();
        web.perform(get("/api/admin/reports")).andExpect(status().isUnauthorized());
        var list = web.perform(get("/api/admin/reports").header("X-Admin-Key", "test-key"))
                .andExpect(status().isOk()).andReturn();
        String id = json.readTree(list.getResponse().getContentAsByteArray()).get(0).get("ID").asText();
        web.perform(get("/api/admin/reports/{id}/photo", id)).andExpect(status().isUnauthorized());
        web.perform(get("/api/admin/reports/{id}/photo", id).header("X-Admin-Key", "test-key"))
                .andExpect(status().isOk()).andExpect(content().contentType("image/png"));
        move(id, "{\"revision\":0,\"status\":\"RESOLVED\"}", 409);
        move(id, "{\"revision\":0,\"status\":\"ASSIGNED\",\"departmentId\":999}", 400);
        move(id, "{\"revision\":0,\"status\":\"ASSIGNED\",\"departmentId\":1}", 204);
        move(id, "{\"revision\":0,\"status\":\"IN_PROGRESS\"}", 409);
        move(id, "{\"revision\":1,\"status\":\"IN_PROGRESS\"}", 204);
        move(id, "{\"revision\":2,\"status\":\"RESOLVED\"}", 400);
        move(id, "{\"revision\":2,\"status\":\"RESOLVED\",\"citizenMessage\":\"정비 완료\"}", 204);
        web.perform(post("/api/tracking").contentType("application/json")
                .content("{\"receipt\":\"" + receipt + "\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.report.STATUS").value("RESOLVED"))
                .andExpect(jsonPath("$.report.LOCATION_STATUS").value("NEEDS_LOCATION"))
                .andExpect(jsonPath("$.report.ID").doesNotExist())
                .andExpect(jsonPath("$.history.length()").value(4))
                .andExpect(jsonPath("$.history[3].CITIZEN_MESSAGE").value("정비 완료"));
        web.perform(post("/api/tracking").contentType("application/json")
                .content("{\"receipt\":\"" + UUID.randomUUID() + "\"}"))
                .andExpect(status().isNotFound());
    }

    @Test
    void rejectsInvalidUploadAndUnpairedCoordinates() throws Exception {
        web.perform(multipart("/api/reports").file(photo()).param("title", "test")
                .param("category", "ROAD").param("consent", "false")).andExpect(status().isBadRequest());
        web.perform(multipart("/api/reports").file(photo()).param("title", "test")
                .param("category", "ROAD").param("consent", "true").param("lat", "37.4"))
                .andExpect(status().isBadRequest());
        web.perform(multipart("/api/reports").file(new MockMultipartFile("photo", "test.jpg", "image/jpeg", new byte[3]))
                .param("title", "test").param("category", "ROAD").param("consent", "true"))
                .andExpect(status().isBadRequest());
    }

    @Test
    void hostedWorkflowPreservesExistingTransitions() {
        var workflow = new HostedWorkflow();
        assertTrue(workflow.allowsIntake("road", "danger", "pending"));
        assertFalse(workflow.allowsIntake("other", "danger", "pending"));
        assertTrue(workflow.allowsTransition("closed", "reviewing", false));
        assertTrue(workflow.allowsTransition("in_progress", "resolved", true));
        assertFalse(workflow.allowsTransition("in_progress", "resolved", false));
        assertFalse(workflow.allowsTransition("unassigned", "resolved", true));
    }

    @Test
    void databaseRejectsOrphanRows() {
        UUID missing = UUID.randomUUID();
        assertThrows(DataIntegrityViolationException.class,
                () -> jdbc.update("INSERT INTO report_location VALUES(?,?,?)", missing, 37.4, 129.1));
        assertThrows(DataIntegrityViolationException.class,
                () -> jdbc.update("INSERT INTO report_photo VALUES(?,?)", missing, new byte[1]));
        assertThrows(DataIntegrityViolationException.class,
                () -> jdbc.update("INSERT INTO case_event(report_id,revision,status) VALUES(?,0,'RECEIVED')", missing));
        assertThrows(DataIntegrityViolationException.class,
                () -> jdbc.update("INSERT INTO report(id,receipt,category,title,status,department_id) VALUES(?,?,'ROAD','x','ASSIGNED',999)",
                        missing, UUID.randomUUID()));
    }

    private String submit() throws Exception {
        var response = web.perform(multipart("/api/reports").file(photo()).param("title", "보도 파손")
                .param("category", "ROAD").param("consent", "true")).andExpect(status().isCreated()).andReturn();
        return json.readTree(response.getResponse().getContentAsByteArray()).get("receipt").asText();
    }

    private MockMultipartFile photo() throws Exception {
        var bytes = new ByteArrayOutputStream();
        ImageIO.write(new BufferedImage(10, 10, BufferedImage.TYPE_INT_RGB), "png", bytes);
        return new MockMultipartFile("photo", "test.png", "image/png", bytes.toByteArray());
    }

    private void move(String id, String body, int expected) throws Exception {
        web.perform(patch("/api/admin/reports/{id}", id).header("X-Admin-Key", "test-key")
                .contentType("application/json").content(body)).andExpect(status().is(expected));
    }
}
