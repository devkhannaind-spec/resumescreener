import { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { api } from '../api/client.js';
import ScoreBadge from '../components/ScoreBadge.jsx';

export default function CandidateDetail() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [candidate, setCandidate] = useState(null);
  const [screening, setScreening] = useState(null);
  const [attempts, setAttempts] = useState([]);
  const [rescreening, setRescreening] = useState(false);
  const [error, setError] = useState(null);

  async function load() {
    setError(null);
    try {
      const { data } = await api.get(`/candidates/${id}`);
      setCandidate(data.candidate);
      setScreening(data.screening);
      setAttempts(data.attempts);
    } catch (err) {
      setError(err.response?.data?.message || 'Could not load candidate details');
    }
  }

  useEffect(() => {
    load();
  }, [id]);

  async function handleRescreen() {
    setRescreening(true);
    setError(null);
    try {
      await api.post(`/candidates/${id}/rescreen`);
      // Rescreen is async (queued, no socket subscription on this page), so
      // without polling the page would look frozen even though the worker
      // finished - poll until the candidate leaves a non-terminal state.
      for (let i = 0; i < 20; i++) {
        await new Promise((resolve) => setTimeout(resolve, 1200));
        const { data } = await api.get(`/candidates/${id}`);
        setCandidate(data.candidate);
        setScreening(data.screening);
        setAttempts(data.attempts);
        if (data.candidate.status === 'done' || data.candidate.status === 'failed') break;
      }
    } catch (err) {
      setError(err.response?.data?.message || 'Could not rescreen candidate');
    } finally {
      setRescreening(false);
    }
  }

  if (error && !candidate) return <div className="page"><div className="alert alert-error">{error}</div></div>;
  if (!candidate) return <div className="page"><p className="muted">Loading…</p></div>;

  return (
    <div className="page">
      <button className="btn btn-ghost back-link" onClick={() => navigate(-1)}>← Back</button>

      <div className="page-header">
        <div>
          <h1>{candidate.parsed_name || candidate.original_filename}</h1>
          <p className="muted">
            {candidate.parsed_email && <span>{candidate.parsed_email} · </span>}
            {candidate.file_url && (
              <a href={candidate.file_url} target="_blank" rel="noreferrer">View original file</a>
            )}
          </p>
        </div>
        <button className="btn btn-primary" onClick={handleRescreen} disabled={rescreening || (!candidate.file_url && !candidate.extracted_text)}>
          {rescreening ? 'Rescreening…' : 'Rescreen'}
        </button>
      </div>

      {error && <div className="alert alert-error">{error}</div>}

      {!screening ? (
        <div className="card">
          <p className="muted">
            {candidate.status === 'failed'
              ? `Screening failed: ${candidate.error_message || 'unknown error'}`
              : 'Screening not complete yet.'}
          </p>
        </div>
      ) : (
        <>
          <div className="card score-grid">
            <ScoreStat label="Overall" score={screening.overall_score} big />
            <ScoreStat label="Skills" score={screening.skills_score} />
            <ScoreStat label="Experience" score={screening.experience_score} />
            <ScoreStat label="Education" score={screening.education_score} />
          </div>

          <div className="card">
            <h2>Summary</h2>
            <p>{screening.summary}</p>
          </div>

          <div className="card">
            <h2>Matched requirements</h2>
            {screening.matched.length === 0 ? (
              <p className="muted">No verifiable matches found.</p>
            ) : (
              <ul className="evidence-list">
                {screening.matched.map((m, i) => (
                  <li key={i}>
                    <strong>{m.requirement}</strong>
                    <blockquote>"{m.evidence}"</blockquote>
                  </li>
                ))}
              </ul>
            )}
          </div>

          {screening.missing.length > 0 && (
            <div className="card">
              <h2>Missing</h2>
              <ul className="tag-list">
                {screening.missing.map((m, i) => <li key={i} className="badge badge-low">{m}</li>)}
              </ul>
            </div>
          )}

          {screening.red_flags.length > 0 && (
            <div className="card">
              <h2>Red flags</h2>
              <ul className="tag-list">
                {screening.red_flags.map((f, i) => <li key={i} className="badge badge-mid">{f}</li>)}
              </ul>
            </div>
          )}
        </>
      )}

      {attempts.length > 0 && (
        <div className="card">
          <h2>Processing history</h2>
          <table className="ranked-table">
            <thead>
              <tr><th>Attempt</th><th>Stage</th><th>Status</th><th>Duration</th><th>Error</th></tr>
            </thead>
            <tbody>
              {attempts.map((a) => (
                <tr key={a.id}>
                  <td>{a.attempt_no}</td>
                  <td>{a.stage}</td>
                  <td><span className={`badge ${a.status === 'success' ? 'badge-high' : 'badge-low'}`}>{a.status}</span></td>
                  <td>{a.duration_ms}ms</td>
                  <td className="muted truncate">{a.error_message || ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function ScoreStat({ label, score, big }) {
  return (
    <div className={`score-stat ${big ? 'score-stat-big' : ''}`}>
      <ScoreBadge score={score} />
      <span className="score-stat-label">{label}</span>
    </div>
  );
}
