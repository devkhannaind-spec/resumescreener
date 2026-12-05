import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api } from '../api/client.js';
import { getSocket } from '../api/socket.js';

export default function BatchLive() {
  const { jobId, batchId } = useParams();
  const navigate = useNavigate();
  const [batch, setBatch] = useState(null);
  const [candidates, setCandidates] = useState([]);
  const [error, setError] = useState(null);

  // Always fetch current state before trusting events, and re-fetch on every
  // (re)connect - a socket that drops and reconnects mid-batch would otherwise
  // miss whatever happened while disconnected and leave the UI stuck stale.
  useEffect(() => {
    let cancelled = false;
    const socket = getSocket();

    async function refresh() {
      try {
        const { data } = await api.get(`/batches/${batchId}`);
        if (cancelled) return;
        setError(null);
        setBatch(data.batch);
        setCandidates(data.candidates);
      } catch (err) {
        if (!cancelled) {
          setError(err.response?.data?.message || 'Could not load batch status');
        }
      }
    }

    function onConnect() {
      socket.emit('join-batch', batchId);
      refresh();
    }

    function onUpdate(payload) {
      if (payload.batchId !== batchId) return;
      setBatch((prev) => (prev ? {
        ...prev,
        processed_count: payload.processedCount ?? prev.processed_count,
        failed_count: payload.failedCount ?? prev.failed_count,
        status: payload.batchStatus ?? prev.status,
      } : prev));

      // Refresh the candidate list too so per-row status stays in sync.
      refresh();
    }

    socket.on('connect', onConnect);
    socket.on('batch:update', onUpdate);
    if (socket.connected) onConnect();
    else refresh();

    const pollTimer = setInterval(() => {
      refresh();
    }, 3000);

    return () => {
      cancelled = true;
      clearInterval(pollTimer);
      socket.off('connect', onConnect);
      socket.off('batch:update', onUpdate);
      socket.emit('leave-batch', batchId);
    };
  }, [batchId]);

  if (error && !batch) return <div className="page"><div className="alert alert-error">{error}</div></div>;
  if (!batch) return <div className="page"><p className="muted">Loading…</p></div>;

  const total = batch.total_count || 1;
  const done = batch.processed_count + batch.failed_count;
  const pct = Math.round((done / total) * 100);

  return (
    <div className="page">
      <Link to={`/jobs/${jobId}`} className="back-link">← Back to job</Link>
      <h1>Batch progress</h1>

      <div className="card">
        <div className="progress-header">
          <span>{done} / {batch.total_count} processed</span>
          <span className={`badge ${batch.status === 'completed' ? 'badge-high' : 'badge-mid'}`}>{batch.status}</span>
        </div>
        <div className="progress-bar">
          <div className="progress-bar-fill" style={{ width: `${pct}%` }} />
        </div>
        <p className="muted">{batch.failed_count} failed</p>
      </div>

      <div className="card">
        <table className="ranked-table">
          <thead>
            <tr>
              <th>File</th>
              <th>Name</th>
              <th>Status</th>
              <th>Error</th>
            </tr>
          </thead>
          <tbody>
            {candidates.map((c) => (
              <tr
                key={c.id}
                className={c.status === 'done' ? 'clickable-row' : ''}
                onClick={() => c.status === 'done' && navigate(`/candidates/${c.id}`)}
              >
                <td>{c.original_filename}</td>
                <td>{c.parsed_name || '—'}</td>
                <td><StatusPill status={c.status} /></td>
                <td className="muted truncate">{c.error_message || ''}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function StatusPill({ status }) {
  const tone = {
    pending: 'badge-neutral',
    parsing: 'badge-mid',
    scoring: 'badge-mid',
    done: 'badge-high',
    failed: 'badge-low',
  }[status] || 'badge-neutral';
  return <span className={`badge ${tone}`}>{status}</span>;
}
