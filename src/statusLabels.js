const LABELS = {
  todo: 'Not started',
  doing: 'In progress',
  done: 'Completed',
  pending: 'Waiting to run',
  running: 'Running',
  waiting: 'Needs your input',
  skipped: 'Skipped',
  failed: 'Failed',
  cancelled: 'Stopped',
};

export const statusLabel = (status) => LABELS[status] || status;
