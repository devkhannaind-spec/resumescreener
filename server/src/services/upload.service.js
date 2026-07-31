import { cloudinary } from '../config/cloudinary.js';

function uploadBuffer(buffer, options) {
  return new Promise((resolve, reject) => {
    const stream = cloudinary.uploader.upload_stream(options, (err, result) => {
      if (err) return reject(err);
      resolve(result);
    });
    stream.end(buffer);
  });
}

// NOTE: this Cloudinary account has PDF/ZIP raw delivery blocked account-wide
// (verified: a .txt raw upload delivers fine, .pdf 401s regardless of
// delivery type - upload/private/authenticated - or sign_url). That block is
// unconditional and can't be bypassed from code; it has to be turned off in
// the Cloudinary dashboard (Settings -> Security -> allow PDF/ZIP delivery).

// Called from the worker (not the upload request) so a slow Cloudinary round
// trip never blocks the 202 response to the recruiter.
export async function uploadResumeBuffer(buffer, batchId, originalFilename) {
  const result = await uploadBuffer(buffer, {
    folder: `resume-screener/${batchId}`,
    resource_type: 'raw',
    use_filename: true,
    unique_filename: true,
    filename_override: originalFilename,
  });

  return {
    url: result.secure_url,
    publicId: result.public_id,
    bytes: result.bytes,
  };
}

export async function deleteResume(publicId) {
  await cloudinary.uploader.destroy(publicId, { resource_type: 'raw' });
}
