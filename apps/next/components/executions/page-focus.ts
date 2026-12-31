/**
 * Where the run page puts the keyboard focus when the control that had it goes
 * away: the page itself once a re-run started, and the end of the step once a
 * replaced draft was discarded.
 */

export const RUN_PAGE_ID = "run-page";
export const STEP_FOOTER_ID = "step-footer";

const focusById = (id: string) => {
  document.getElementById(id)?.focus({ preventScroll: true });
};

export const focusRunPage = () => {
  focusById(RUN_PAGE_ID);
};

export const focusStepFooter = () => {
  focusById(STEP_FOOTER_ID);
};
