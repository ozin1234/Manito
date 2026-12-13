package kr.kroad;

import java.util.Map;
import java.util.Set;
import org.springframework.stereotype.Service;

@Service
class HostedWorkflow {
    private static final Set<String> TOPICS = Set.of("living", "road", "safety");
    private static final Set<String> RISKS = Set.of("danger", "near_miss", "caution");
    private static final Map<String, Set<String>> NEXT = Map.of(
            "unassigned", Set.of("reviewing", "assigned"),
            "reviewing", Set.of("assigned", "in_progress", "closed"),
            "assigned", Set.of("reviewing", "in_progress"),
            "in_progress", Set.of("reviewing", "resolved"),
            "resolved", Set.of("in_progress", "closed"),
            "closed", Set.of("reviewing"));

    boolean allowsIntake(String topic, String risk, String location) {
        return topic != null && TOPICS.contains(topic) && risk != null && RISKS.contains(risk)
                && ("pending".equals(location) || "provided".equals(location));
    }

    boolean allowsTransition(String current, String requested, boolean departmentProvided) {
        if (current == null || requested == null || !NEXT.containsKey(current)) return false;
        if (Set.of("assigned", "in_progress", "resolved").contains(requested) && !departmentProvided) return false;
        return current.equals(requested) || NEXT.get(current).contains(requested);
    }
}
