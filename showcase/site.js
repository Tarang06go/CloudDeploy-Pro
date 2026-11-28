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
  document.querySelector('.traffic-map').dataset.phase = String(index);
  byId('traffic-live').textContent = [
    'New release serving',
    'Previous release serving',
    'Restored release serving',
    'Recovered release serving',
  ][index];
  byId('traffic-other').textContent = [
    'Probe passed',
    'Candidate rejected',
    'Rollback complete',
    'Executor restarted',
  ][index];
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
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
const diagram = document.querySelector('.diagram');
for (const tab of diagram.querySelectorAll('button[data-flow]')) {
  tab.onclick = () => {
    diagram.dataset.flow = tab.dataset.flow;
    for (const sibling of diagram.querySelectorAll('button'))
      sibling.setAttribute('aria-pressed', String(sibling === tab));
    diagram.querySelector('.map-detail').textContent =
      tab.dataset.flow === 'deploy'
        ? 'Signed push → executor → health-gated release'
        : 'Private upload → SQS → parallel Lambda workers';
  };
}
diagram.onpointermove = (event) => {
  if (reducedMotion.matches || event.pointerType !== 'mouse') return;
  const rect = diagram.getBoundingClientRect();
  byId('map-plane').setAttribute(
    'transform',
    'translate(' +
      ((event.clientX - rect.left) / rect.width - 0.5) * 8 +
      ' ' +
      ((event.clientY - rect.top) / rect.height - 0.5) * 6 +
      ')'
  );
};
diagram.onpointerleave = () => byId('map-plane').removeAttribute('transform');
const stages = [
  'push → verify HMAC and record the commit SHA',
  'build → check out the recorded SHA and build its image',
  'deploy → start the candidate and probe HTTP readiness',
  'live → commit the route and forward new requests',
];
const stageButtons = [...document.querySelectorAll('.pipeline button')];
stageButtons.forEach(
  (button, index) =>
    (button.onclick = () => {
      stageButtons.forEach((s) => s.setAttribute('aria-pressed', String(s === button)));
      byId('pipeline-output').textContent = stages[index];
    })
);
const observer = new IntersectionObserver((entries) =>
  entries.forEach((entry) => {
    if (entry.isIntersecting) {
      entry.target.classList.add('reveal');
      if (entry.target.classList.contains('evidence') && !reducedMotion.matches) {
        for (const metric of entry.target.querySelectorAll('strong')) {
          const number = metric.firstChild;
          const label = number.textContent;
          const value = Number(label.replaceAll(',', ''));
          if (!value || !Number.isFinite(value)) continue;
          metric.setAttribute('aria-label', metric.textContent);
          const decimals = label.split('.')[1]?.length || 0;
          const format = new Intl.NumberFormat('en-US', { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
          const start = performance.now();
          const draw = (now) => {
            const progress = Math.min(1, Math.max(0, (now - start) / 550));
            number.textContent = format.format(value * (1 - (1 - progress) ** 3));
            if (progress < 1) requestAnimationFrame(draw);
          };
          requestAnimationFrame(draw);
        }
      }
      observer.unobserve(entry.target);
    }
  })
);
document.querySelectorAll('.evidence,.console,.paths').forEach((el) => observer.observe(el));
