import { useEffect, useState } from 'react';
import LineIcon from './LineIcon.jsx';
import { plainError } from './plain-error.mjs';

function fileName(filePath) {
  return String(filePath || '').split(/[\\/]/).pop() || 'file';
}

function parentFolder(filePath) {
  const raw = String(filePath || '');
  const trimmed = raw.replace(/[\\/][^\\/]+$/, '');
  return trimmed || raw;
}

/**
 * Calm recovery strip for paid online fal jobs that were interrupted by a stop, crash, or restart.
 * Renders nothing when there are no pending jobs or fresh saves to report.
 */
export default function OnlineJobRecoveryBar({ desktop, visible = true }) {
  const [jobs, setJobs] = useState([]);
  const [notes, setNotes] = useState({});
  const [busyId, setBusyId] = useState('');
  const [saved, setSaved] = useState([]);

  useEffect(() => {
    if (!visible || !desktop?.onlineJobsPending) return undefined;
    let cancelled = false;
    Promise.resolve(desktop.onlineJobsPending())
      .then((list) => {
        if (!cancelled) setJobs(Array.isArray(list) ? list : []);
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [desktop, visible]);

  if (!desktop?.onlineJobsPending || (!jobs.length && !saved.length)) return null;

  const recover = async (job) => {
    if (!desktop.onlineJobsRecover || busyId) return;
    setBusyId(job.id);
    setNotes((n) => ({ ...n, [job.id]: '' }));
    try {
      const res = await desktop.onlineJobsRecover(job.id);
      if (res?.status === 'collected') {
        setJobs((prev) => prev.filter((item) => item.id !== job.id));
        setSaved((prev) => [
          ...prev.filter((item) => item.id !== job.id),
          { id: job.id, label: job.label || 'Online job', file: res.file || '' },
        ]);
      } else if (res?.status === 'running') {
        setNotes((n) => ({ ...n, [job.id]: 'Still finishing on fal — try again in a moment.' }));
      } else if (res?.status === 'failed') {
        setJobs((prev) => prev.map((item) => (item.id === job.id ? { ...item, status: 'failed' } : item)));
        setNotes((n) => ({ ...n, [job.id]: plainError(res.error || 'fal could not finish this job.') }));
      }
    } catch (error) {
      setNotes((n) => ({ ...n, [job.id]: plainError(error?.message || error) }));
    } finally {
      setBusyId('');
    }
  };

  const dismiss = (job) => {
    setJobs((prev) => prev.filter((item) => item.id !== job.id));
    setNotes((n) => {
      const next = { ...n };
      delete next[job.id];
      return next;
    });
    Promise.resolve(desktop.onlineJobsDismiss?.(job.id)).catch(() => {});
  };

  const reveal = (item) => {
    const folder = parentFolder(item.file);
    if (folder) Promise.resolve(desktop.showFolder?.(folder)).catch(() => {});
  };

  return (
    <section className="online-job-recovery" role="status" aria-label="Unfinished online jobs">
      {jobs.map((job) => {
        const busy = busyId === job.id;
        const note = notes[job.id] || (job.status === 'completed'
          ? 'Finished on fal and ready to save.'
          : job.status === 'failed'
            ? plainError(job.error || 'fal could not finish this job.')
            : 'Waiting on fal from an earlier run.');
        return (
          <div className={`online-job-row${job.status === 'failed' ? ' is-failed' : ''}`} key={job.id}>
            <span className="online-job-dot" aria-hidden="true" />
            <div className="online-job-copy">
              <strong>{job.label || 'Online job'}</strong>
              {job.promptSnippet && <span className="online-job-snippet">{job.promptSnippet}</span>}
              <small>{note}</small>
            </div>
            <div className="online-job-actions">
              {job.status !== 'failed' && (
                <button type="button" className="primary" disabled={!!busyId} onClick={() => recover(job)}>
                  {busy ? 'Checking…' : 'Recover'}
                </button>
              )}
              <button type="button" disabled={busy} onClick={() => dismiss(job)}>
                Dismiss
              </button>
            </div>
          </div>
        );
      })}
      {saved.map((item) => (
        <div className="online-job-row is-saved" key={`saved-${item.id}`}>
          <LineIcon name="check" size={15} />
          <div className="online-job-copy">
            <strong>Saved {fileName(item.file)}</strong>
            <small>{item.label}</small>
          </div>
          <div className="online-job-actions">
            {item.file && desktop.showFolder && (
              <button type="button" onClick={() => reveal(item)}>
                <LineIcon name="folder" size={14} /> Show in folder
              </button>
            )}
            <button
              type="button"
              className="online-job-close"
              aria-label="Close saved notice"
              onClick={() => setSaved((prev) => prev.filter((x) => x.id !== item.id))}
            >
              ×
            </button>
          </div>
        </div>
      ))}
    </section>
  );
}
