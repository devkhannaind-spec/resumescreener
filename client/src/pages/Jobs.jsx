import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api/client.js';

export default function Jobs() {
  const [jobs, setJobs] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [showForm, setShowForm] = useState(false);

  async function loadJobs() {
    setLoading(true);
    setError(null);
    try {
      const { data } = await api.get('/jobs');
      setJobs(data.jobs);
    } catch (err) {
      setError(err.response?.data?.message || 'Could not load job openings');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadJobs();
  }, []);

  return (
    <div className="page">
      <div className="page-header">
        <h1>Job openings</h1>
        <button className="btn btn-primary" onClick={() => setShowForm((v) => !v)}>
          {showForm ? 'Cancel' : 'New job'}
        </button>
      </div>

      {showForm && (
        <CreateJobForm
          onCreated={() => {
            setShowForm(false);
            loadJobs();
          }}
        />
      )}

      {error && <div className="alert alert-error">{error}</div>}

      {loading ? (
        <p className="muted">Loading…</p>
      ) : jobs.length === 0 ? (
        <p className="muted">No job openings yet. Create one to start screening resumes.</p>
      ) : (
        <div className="job-grid">
          {jobs.map((job) => (
            <Link key={job.id} to={`/jobs/${job.id}`} className="job-card">
              <h3>{job.title}</h3>
              <p className="muted">{job.description.slice(0, 140)}{job.description.length > 140 ? '…' : ''}</p>
              <div className="job-card-meta">
                <span>{job.batch_count} batch{job.batch_count === 1 ? '' : 'es'}</span>
                {Boolean(job.blind_mode) && <span className="badge badge-neutral">Blind mode</span>}
              </div>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}

function CreateJobForm({ onCreated }) {
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [requirements, setRequirements] = useState('');
  const [minExperience, setMinExperience] = useState(0);
  const [blindMode, setBlindMode] = useState(false);
  const [error, setError] = useState(null);
  const [saving, setSaving] = useState(false);

  async function handleSubmit(e) {
    e.preventDefault();
    setError(null);
    setSaving(true);
    try {
      await api.post('/jobs', {
        title,
        description,
        requirements: requirements.split(',').map((r) => r.trim()).filter(Boolean),
        minExperience: Number(minExperience) || 0,
        blindMode,
      });
      onCreated();
    } catch (err) {
      setError(err.response?.data?.message || 'Could not create job');
    } finally {
      setSaving(false);
    }
  }

  return (
    <form className="card form" onSubmit={handleSubmit}>
      {error && <div className="alert alert-error">{error}</div>}
      <label>
        Title
        <input value={title} onChange={(e) => setTitle(e.target.value)} required autoFocus />
      </label>
      <label>
        Job description
        <textarea rows={5} value={description} onChange={(e) => setDescription(e.target.value)} required minLength={10} />
      </label>
      <label>
        Requirements (comma separated)
        <input
          value={requirements}
          onChange={(e) => setRequirements(e.target.value)}
          placeholder="React, 3+ yrs, Kubernetes"
        />
      </label>
      <label>
        Minimum experience (years)
        <input type="number" min={0} value={minExperience} onChange={(e) => setMinExperience(e.target.value)} />
      </label>
      <label className="checkbox-row">
        <input type="checkbox" checked={blindMode} onChange={(e) => setBlindMode(e.target.checked)} />
        Blind mode (hide name/contact details from the AI reviewer)
      </label>
      <button className="btn btn-primary" type="submit" disabled={saving}>
        {saving ? 'Creating…' : 'Create job'}
      </button>
    </form>
  );
}
