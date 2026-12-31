import type { VisitActionOutcome } from "./use-execution-detail";

type ReloadRequest = {
  started: boolean;
  settle: (outcome: VisitActionOutcome) => void;
};

/**
 * Callers waiting to hear whether a reload landed. A read answers only the
 * requests made before it started, and one a newer read overtook leaves its
 * requests to that read.
 */
export function createReloadRequests() {
  let requests: ReloadRequest[] = [];
  return {
    add: () =>
      new Promise<VisitActionOutcome>((resolve) => {
        requests.push({ started: false, settle: resolve });
      }),
    readStarted: () => {
      for (const request of requests) request.started = true;
    },
    readSettled: (outcome: VisitActionOutcome) => {
      const answered = requests.filter((request) => request.started);
      requests = requests.filter((request) => !request.started);
      for (const request of answered) request.settle(outcome);
    },
  };
}
