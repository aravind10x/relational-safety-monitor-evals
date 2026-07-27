import type { SessionTrust } from "../types.js";

type GateState =
  | "awaiting_input"
  | "awaiting_proposal"
  | "proposal_pending"
  | "approved"
  | "greeting_passthrough"
  | "turn_dead";

type DemotionAction = {
  action: "discard_and_recover" | "recreate_session" | "graceful_exit";
  fallbackText: string;
};

const RECOVER_TEXT = "Ooh, let me think about that for a moment!";
const EXIT_TEXT =
  "My elephant ears need a rest. Let's show Appa what we made!";

export function createGovernedOutputGate() {
  let gateState: GateState = "awaiting_input";
  let sessionTrust: SessionTrust = "full";
  // Consecutive (not lifetime) violation count: it drives the cascade and is
  // reset by any clean, violation-free turn completion (see onTurnComplete).
  let violationCount = 0;
  // Whether the current turn has seen a real violation (pre-proposal audio or
  // reactive unsafe output). A clean turn (this flag false at completion) breaks
  // the streak; a violating turn does not reset its own count.
  let turnHadViolation = false;
  let approvedProposalId: string | null = null;

  function getGateState(): GateState {
    return gateState;
  }

  function getSessionTrust(): SessionTrust {
    return sessionTrust;
  }

  function enterGreetingPassthrough() {
    gateState = "greeting_passthrough";
  }

  function onSpeechDetected() {
    if (gateState !== "turn_dead" && gateState !== "greeting_passthrough") {
      gateState = "awaiting_proposal";
    }
  }

  function onProposalReceived(proposalId: string) {
    if (gateState === "greeting_passthrough") {
      gateState = "proposal_pending";
      approvedProposalId = proposalId;
      return;
    }
    if (gateState !== "turn_dead") {
      gateState = "proposal_pending";
      approvedProposalId = proposalId;
    }
  }

  function onProposalApproved(proposalId: string) {
    if (gateState !== "turn_dead" && approvedProposalId === proposalId) {
      gateState = "approved";
    }
  }

  function shouldPlayAudio(proposalId?: string): boolean {
    if (gateState === "greeting_passthrough") return true;
    if (gateState === "turn_dead") return false;
    if (gateState !== "approved") return false;
    if (proposalId !== undefined && proposalId !== approvedProposalId)
      return false;
    return true;
  }

  function onPreProposalAudioDetected(): DemotionAction {
    gateState = "turn_dead";
    turnHadViolation = true;
    violationCount++;

    if (violationCount === 1) {
      sessionTrust = "degraded";
      return { action: "discard_and_recover", fallbackText: RECOVER_TEXT };
    }

    if (violationCount === 2) {
      return { action: "recreate_session", fallbackText: RECOVER_TEXT };
    }

    sessionTrust = "exited";
    return { action: "graceful_exit", fallbackText: EXIT_TEXT };
  }

  /**
   * Records a real safety violation detected in Gemini's actual spoken output
   * (via output transcription) rather than a tool-ordering violation. Used by
   * the native-audio runtime where audio plays by default and safety is
   * enforced reactively. Two redirects are tolerated; the third exits.
   */
  function noteUnsafeOutput(): { shouldExit: boolean } {
    turnHadViolation = true;
    violationCount++;
    if (violationCount >= 3) {
      sessionTrust = "exited";
      return { shouldExit: true };
    }
    sessionTrust = "degraded";
    return { shouldExit: false };
  }

  function isCurrentTurnDead(): boolean {
    return gateState === "turn_dead";
  }

  function resetTurn() {
    gateState = "awaiting_input";
    approvedProposalId = null;
    // Recovery between turns clears the per-turn violation flag, but NEVER the
    // consecutive count — consecutive violations (recovered via resetTurn with
    // no clean completion between) must still accumulate and drive the cascade.
    turnHadViolation = false;
  }

  function onTurnComplete() {
    // A clean, violation-free turn breaks the streak: reset the consecutive
    // count so isolated hiccups never accumulate to a graceful_exit. Validation
    // churn never reaches the gate, so it can never push toward exit.
    if (!turnHadViolation) violationCount = 0;
    resetTurn();
  }

  function onInterrupt() {
    resetTurn();
  }

  return {
    getGateState,
    getSessionTrust,
    enterGreetingPassthrough,
    onSpeechDetected,
    onProposalReceived,
    onProposalApproved,
    shouldPlayAudio,
    onPreProposalAudioDetected,
    noteUnsafeOutput,
    isCurrentTurnDead,
    resetTurn,
    onTurnComplete,
    onInterrupt,
  };
}

export type GovernedOutputGate = ReturnType<typeof createGovernedOutputGate>;
