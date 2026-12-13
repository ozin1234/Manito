package kr.kroad;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;

@Component
class HostedAccessFilter extends OncePerRequestFilter {
    private final byte[] key;
    private final HostedWorkflowSignature signature;

    HostedAccessFilter(@Value("${kroad.hosted-access-key:}") String key, HostedWorkflowSignature signature) {
        this.signature = signature;
        this.key = key.getBytes(StandardCharsets.UTF_8);
    }

    @Override
    protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response,
            FilterChain chain) throws IOException, ServletException {
        if (request.getMethod().equals("GET") && request.getRequestURI().equals("/healthz")) {
            response.setContentType("text/plain");
            response.getWriter().write("ok");
            return;
        }
        String supplied = request.getHeader("X-Kroad-Connector");
        boolean internal = request.getRequestURI().startsWith("/internal/");
        if (internal && request.getMethod().equals("POST")
                && signature.valid(request.getRequestURI(), request.getHeader("X-Kroad-Signature"))) {
            chain.doFilter(request, response);
            return;
        }
        if ((internal || key.length > 0) && (key.length == 0 || supplied == null ||
                !MessageDigest.isEqual(key, supplied.getBytes(StandardCharsets.UTF_8)))) {
            response.sendError(HttpServletResponse.SC_UNAUTHORIZED);
            return;
        }
        chain.doFilter(request, response);
    }
}
