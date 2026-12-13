package kr.kroad;

import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/internal/workflow")
class HostedWorkflowController {
    record Intake(String topic, String risk, String location) {}
    record Transition(String current, String requested, boolean departmentProvided) {}
    record Decision(boolean approved) {}
    private final HostedWorkflow workflow;

    HostedWorkflowController(HostedWorkflow workflow) {
        this.workflow = workflow;
    }

    @PostMapping("/intake")
    Decision intake(@RequestBody Intake input) {
        return new Decision(workflow.allowsIntake(input.topic(), input.risk(), input.location()));
    }

    @PostMapping("/transition")
    Decision transition(@RequestBody Transition input) {
        return new Decision(workflow.allowsTransition(input.current(), input.requested(), input.departmentProvided()));
    }
}
