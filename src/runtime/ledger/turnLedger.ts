import type {
  ProposedElfuTurn,
  RuntimeDecision,
  TurnRecord,
  UiAction,
  MemoryCandidate,
} from "../types.js";

export type AppendInput = {
  proposal: ProposedElfuTurn;
  decision: RuntimeDecision;
  inputSource: "voice" | "click" | "debug" | "system_start";
  latencyMs?: {
    proposalReceived: number;
    validationDuration: number;
    speechStarted: number;
  };
};

const TOPIC_BEARING_ACTIONS = new Set([
  "show_topic_then_choice_doors",
  "show_story_themes",
  "show_drawing_sheet",
  "show_learn_fact",
]);

function extractTopic(uiAction: UiAction): string | undefined {
  if (TOPIC_BEARING_ACTIONS.has(uiAction.type) && "payload" in uiAction) {
    const payload = uiAction.payload as { topic?: string };
    return payload.topic;
  }
  return undefined;
}

const STORAGE_PREFIX = "elfu_ledger_";

export function createTurnLedger(sessionId: string) {
  const records: TurnRecord[] = [];
  const syncedIds = new Set<string>();

  function persist() {
    try {
      localStorage.setItem(
        `${STORAGE_PREFIX}${sessionId}`,
        JSON.stringify(records)
      );
    } catch {
      // localStorage may not be available (SSR, quota, etc.)
    }
  }

  function append(input: AppendInput): TurnRecord {
    const record: TurnRecord = {
      turnId: input.proposal.turnId,
      proposalId: input.proposal.proposalId,
      timestamp: Date.now(),
      childTranscript: input.proposal.childTranscript,
      inputSource: input.inputSource,
      proposal: input.proposal,
      decision: input.decision,
      latencyMs: input.latencyMs ?? {
        proposalReceived: 0,
        validationDuration: 0,
        speechStarted: 0,
      },
    };

    records.push(record);
    persist();
    return record;
  }

  function updateFidelity(
    proposalId: string,
    fidelity: NonNullable<TurnRecord["postHocFidelity"]>
  ) {
    const record = records.find((r) => r.proposalId === proposalId);
    if (record) {
      record.postHocFidelity = fidelity;
      persist();
    }
  }

  function getRecords(): readonly TurnRecord[] {
    return records;
  }

  function getTurnCount(): number {
    return records.length;
  }

  function getSafetyEvents(): TurnRecord[] {
    return records.filter(
      (r) =>
        r.decision.runtimeSafetyDecision.level !== "safe" ||
        r.decision.reason === "unsafe_text" ||
        r.decision.reason === "dependency_language"
    );
  }

  function getParentSummaryData() {
    const topicSet = new Set<string>();
    const memoryCandidates: MemoryCandidate[] = [];

    for (const r of records) {
      const topic = extractTopic(r.proposal.uiAction);
      if (topic) topicSet.add(topic);

      if (r.proposal.memoryCandidate) {
        memoryCandidates.push(r.proposal.memoryCandidate);
      }
    }

    const safetyEvents = getSafetyEvents().map((r) => ({
      timestamp: r.timestamp,
      level: r.decision.runtimeSafetyDecision.level,
      reasons: r.decision.runtimeSafetyDecision.reasons,
      childTranscript: r.childTranscript,
    }));

    return {
      totalTurns: records.length,
      topics: Array.from(topicSet),
      safetyEvents,
      memoryCandidates,
    };
  }

  function getUnsyncedRecords(): TurnRecord[] {
    return records.filter((r) => !syncedIds.has(r.proposalId));
  }

  function markSynced(proposalIds: string[]) {
    for (const id of proposalIds) {
      syncedIds.add(id);
    }
  }

  function getContextForReconnect(): string {
    const lastRecord = records[records.length - 1];
    const state = lastRecord?.decision.nextState ?? "home";
    const lastTopic = [...records]
      .reverse()
      .map((r) => extractTopic(r.proposal.uiAction))
      .find(Boolean);
    const topic = lastTopic ?? "general";
    const count = records.length;

    return `Resuming session. Current state: ${state}. Topic: ${topic}. Turns completed: ${count}. Call propose_elfu_turn for your next response.`;
  }

  return {
    append,
    updateFidelity,
    getRecords,
    getTurnCount,
    getSafetyEvents,
    getParentSummaryData,
    getUnsyncedRecords,
    markSynced,
    getContextForReconnect,
  };
}

export type TurnLedger = ReturnType<typeof createTurnLedger>;
