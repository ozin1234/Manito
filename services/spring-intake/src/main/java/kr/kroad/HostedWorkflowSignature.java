package kr.kroad;

import java.security.GeneralSecurityException;
import java.security.KeyFactory;
import java.security.PublicKey;
import java.security.Signature;
import java.security.spec.X509EncodedKeySpec;
import java.time.Instant;
import java.util.Base64;
import org.springframework.stereotype.Component;

import static java.nio.charset.StandardCharsets.UTF_8;

@Component
class HostedWorkflowSignature {
    // Public verification key. The Worker alone holds the signing key.
    private static final String PUBLIC_KEY = "MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAnR1XUfxpGrCT0a8YsLBMiGYXpccEaqDnE/LEEq6rUBIAcFBHHlo+b5rDAkin2e4YGhm8tjoVTjrvQ3maHPhGzH3u76HRpv9qCKSdaRbkQZIkemjS6G9kvCTDDGmREC0cJD15IP9b+sYaGCzKoGPGwIR4IqFmZfyVlHZQ5i/UUmNA29T6bmflmW3JcZL5o+jj33YY0ZkBUskmqc9lnRLHDASp4b7fHlOW4BMkk2SmHlvfqp9JLQ6r//jlu70gVERci159HK1s/AH5pXvwVptsyt4ozdQYAx5DT06YVbCHpKzTffY1Vr3c3C7ZO2yXCUvUNRiFNXJFZRZEZ5h9b0KX7wIDAQAB";
    private final PublicKey key;

    HostedWorkflowSignature() throws GeneralSecurityException {
        key = KeyFactory.getInstance("RSA").generatePublic(
                new X509EncodedKeySpec(Base64.getDecoder().decode(PUBLIC_KEY)));
    }

    boolean valid(String path, String token) {
        if (token == null || !token.matches("[0-9]{10}\\.[A-Za-z0-9_-]{342}")) return false;
        String[] parts = token.split("\\.", 2);
        long now = Instant.now().getEpochSecond();
        long time = Long.parseLong(parts[0]);
        if (time < now - 30 || time > now + 5) return false;
        try {
            Signature verifier = Signature.getInstance("SHA256withRSA");
            verifier.initVerify(key);
            verifier.update((path + "\n" + parts[0]).getBytes(UTF_8));
            return verifier.verify(Base64.getUrlDecoder().decode(parts[1]));
        } catch (GeneralSecurityException e) {
            return false;
        }
    }
}
