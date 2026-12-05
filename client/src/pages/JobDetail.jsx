import { useEffect, useState, useRef } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api } from '../api/client.js';
import ScoreBadge from '../components/ScoreBadge.jsx';

export default function JobDetail() {
  const { jobId } = useParams();
  const navigate = useNavigate();
  const [job, setJob] = useState(null);
  const [batches, setBatches] = useState([]);
  const [rankings, setRankings] = useState([]);
  const [minScore, setMinScore] = useState(0);
  const [missingFilter, setMissingFilter] = useState('');
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState(null);
  const [loadError, setLoadError] = useState(null);
  const fileInputRef = useRef(null);

  async function loadAll() {
    setLoadError(null);
    try {
      const [jobRes, batchesRes, rankingsRes] = await Promise.all([
        api.get(`/jobs/${jobId}`),
        api.get(`/jobs/${jobId}/batches`),
        api.get(`/jobs/${jobId}/rankings`, { params: { limit: 200 } }),
      ]);
      setJob(jobRes.data.job);
      setBatches(batchesRes.data.batches);
      setRankings(rankingsRes.data.rankings);
    } catch (err) {
      setLoadError(err.response?.data?.message || 'Could not load job details');
    }
  }

  useEffect(() => {
    loadAll();
  }, [jobId]);

  async function handleUpload(e) {
    e.preventDefault();
    const files = fileInputRef.current?.files;
    if (!files || files.length === 0) return;

    setUploadError(null);
    setUploading(true);
    try {
      const formData = new FormData();
      for (const file of files) formData.append('resumes', file);

      const { data } = await api.post(`/jobs/${jobId}/batches`, formData);
      navigate(`/jobs/${jobId}/batches/${data.batch.id}`);
    } catch (err) {
      setUploadError(err.response?.data?.message || 'Upload failed');
    } finally {
      setUploading(false);
    }
  }

  const filtered = rankings.filter((r) => {
    if (r.overall_score !== null && r.overall_score < minScore) return false;
    if (missingFilter && !(r.missing || []).some((m) => m.toLowerCase().includes(missingFilter.toLowerCase()))) {
      return false;
    }
    return true;
  });

  if (loadError) return <div className="page"><div className="alert alert-error">{loadError}</div></div>;
  if (!job) return <div className="page"><p className="muted">Loading…</p></div>;

  return (
    <div className="page">
      <Link to="/" className="back-link">← All jobs</Link>
      <div className="page-header">
        <div>
          <h1>{job.title}</h1>
          <p className="muted">{job.description}</p>
        </div>
      </div>

      <div className="card">
        <h2>Upload resumes</h2>
        <form className="upload-form" onSubmit={handleUpload}>
          <input ref={fileInputRef} type="file" multiple accept=".pdf,.docx" required />
          <button className="btn btn-primary" type="submit" disabled={uploading}>
            {uploading ? 'Uploading…' : 'Upload batch'}
          </button>
        </form>
        {uploadError && <div className="alert alert-error">{uploadError}</div>}
      </div>

      {batches.length > 0 && (
        <div className="card">
          <h2>Batches</h2>
          <ul className="batch-list">
            {batches.map((b) => (
              <li key={b.id}>
                <Link to={`/jobs/${jobId}/batches/${b.id}`}>
                  {b.processed_count + b.failed_count}/{b.total_count} processed · {b.status}
                </Link>
                <span className="muted"> — {new Date(b.created_at).toLocaleString()}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="card">
        <div className="page-header">
          <h2>Ranked candidates</h2>
          <div className="filters">
            <label>
              Min score
              <input type="number" min={0} max={100} value={minScore} onChange={(e) => setMinScore(Number(e.target.value) || 0)} />
            </label>
            <label>
              Missing requirement
              <input value={missingFilter} onChange={(e) => setMissingFilter(e.target.value)} placeholder="e.g. Kubernetes" />
            </label>
          </div>
        </div>

        {filtered.length === 0 ? (
          <p className="muted">No candidates yet. Upload a batch to get started.</p>
        ) : (
          <table className="ranked-table">
            <thead>
              <tr>
                <th>Candidate</th>
                <th>Score</th>
                <th>Skills</th>
                <th>Experience</th>
                <th>Status</th>
                <th>Summary</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((r) => (
                <tr key={r.candidate_id} onClick={() => navigate(`/candidates/${r.candidate_id}`)} className="clickable-row">
                  <td>{r.parsed_name || r.original_filename}</td>
                  <td><ScoreBadge score={r.overall_score} /></td>
                  <td>{r.skills_score ?? '—'}</td>
                  <td>{r.experience_score ?? '—'}</td>
                  <td>{r.candidate_status}</td>
                  <td className="truncate">{r.summary || '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
