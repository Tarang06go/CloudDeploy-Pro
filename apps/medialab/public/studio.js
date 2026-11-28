import { CloudDeployClient } from './sdk.js';
const el = (id) => document.getElementById(id);
const { projectId } = await (await fetch('/identity')).json();
const sdk = new CloudDeployClient({ baseUrl: location.origin, projectId });
let file = new File([await (await fetch('/sample.png')).blob()], 'sample.png', {
  type: 'image/png',
});
let preview,
  key = crypto.randomUUID();
function describe() {
  el('filename').textContent = file.name;
  el('source-size').textContent = Math.ceil(file.size / 1024) + ' KB';
}
function result(job) {
  if (!job.downloadUrl) return;
  const img = new Image();
  img.src = job.downloadUrl;
  img.alt = 'Generated thumbnail of ' + job.input.filename;
  el('output').classList.remove('empty');
  el('output').replaceChildren(img);
  el('download').href = job.downloadUrl;
  el('download').hidden = false;
}
async function history() {
  try {
    const page = await sdk.listJobs();
    const list = el('jobs');
    list.replaceChildren();
    for (const j of page.jobs.sort((a, b) => b.createdAt.localeCompare(a.createdAt))) {
      const item = document.createElement('li'),
        name = document.createElement(j.downloadUrl ? 'a' : 'span');
      name.textContent = j.input.filename;
      if (j.downloadUrl) {
        name.href = j.downloadUrl;
        name.target = '_blank';
        name.rel = 'noopener';
      }
      const meta = document.createElement('span');
      meta.textContent =
        j.status + (j.durationMs !== undefined ? ' · ' + j.durationMs + ' ms' : '');
      item.append(name, meta);
      list.append(item);
    }
    if (!page.jobs.length) list.textContent = 'No jobs yet.';
  } catch (e) {
    el('jobs').textContent = e.message;
  }
}
el('file').onchange = () => {
  const selected = el('file').files[0];
  if (!selected) return;
  file = selected;
  key = crypto.randomUUID();
  if (preview) URL.revokeObjectURL(preview);
  preview = URL.createObjectURL(file);
  el('source').src = preview;
  describe();
};
el('run').onclick = async () => {
  el('run').disabled = true;
  el('file').disabled = true;
  try {
    el('status').textContent = 'Uploading…';
    const id = await sdk.upload(file, key);
    const job = await sdk.waitForJob(id, {
      onUpdate: (j) => (el('status').textContent = j.status),
    });
    if (job.status !== 'completed') throw Error(job.error || job.status);
    result(job);
    el('status').textContent = job.width + ' × ' + job.height + ' px · ' + job.durationMs + ' ms';
    key = crypto.randomUUID();
  } catch (e) {
    el('status').textContent = e.message;
  } finally {
    el('file').disabled = false;
    el('run').disabled = false;
    await history();
  }
};
el('refresh').onclick = history;
describe();
el('run').disabled = false;
el('status').textContent = 'Ready';
await history();
