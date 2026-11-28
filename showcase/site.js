const byId = (id) => document.getElementById(id);
const phases = [
  [
    'Healthy rollout',
    '76 requests',
    'A healthy candidate took traffic. The sample observed two serving hosts and zero request errors.',
  ],
  [
    'Failed candidate',
    '897 requests',
    'The candidate failed its health check. All 897 requests reached the previous serving host.',
  ],
  [
    'Rollback',
    '69 requests',
    'Restoring an earlier release took 11.357 seconds. All 69 sampled requests succeeded.',
  ],
  [
    'Executor recovery',
    '195 requests',
    'After an executor restart, the release reached live status. The sample observed zero request errors.',
  ],
];
let active = 0;
function show(index) {
  active = index;
  byId('phase').textContent = phases[index][0];
  byId('step-count').textContent = phases[index][1];
  byId('description').textContent = phases[index][2];
  byId('next').textContent = index === 3 ? 'Replay from start ↺' : 'Next phase →';
  [...byId('steps').children].forEach((button, i) =>
    button.setAttribute('aria-pressed', String(i === index))
  );
}
phases.forEach(([name], i) => {
  const button = document.createElement('button');
  button.textContent = name;
  button.onclick = () => show(i);
  byId('steps').append(button);
});
show(0);
byId('next').onclick = () => show((active + 1) % 4);
for (const tab of ['release', 'compute'])
  byId(tab + '-tab').onclick = () => {
    for (const name of ['release', 'compute']) {
      byId(name).hidden = name !== tab;
      byId(name + '-tab').setAttribute('aria-pressed', String(name === tab));
    }
  };
let previous;
byId('generate').onclick = async () => {
  const btn = byId('generate');
  btn.disabled = true;
  try {
    const img = byId('source');
    await img.decode();
    const canvas = document.createElement('canvas');
    const scale = Math.min(1, 320 / img.naturalWidth, 320 / img.naturalHeight);
    canvas.width = Math.round(img.naturalWidth * scale);
    canvas.height = Math.round(img.naturalHeight * scale);
    canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise((resolve) => canvas.toBlob(resolve));
    if (!blob) throw Error();
    if (previous) URL.revokeObjectURL(previous);
    previous = URL.createObjectURL(blob);
    byId('output').replaceChildren(canvas);
    byId('download').href = previous;
    byId('download').hidden = false;
    byId('result').textContent =
      canvas.width + ' × ' + canvas.height + ' px · ' + Math.round(blob.size / 1024) + ' KB';
  } catch {
    byId('result').textContent = 'The sample could not be processed.';
  } finally {
    btn.disabled = false;
  }
};
