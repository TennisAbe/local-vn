export function createCharacterImageEditor(save) {
  const select = id => document.getElementById(id);
  const panel = select('character-image-editor');
  const picker = select('character-expression');
  const file = select('character-image-file');
  const canvas = select('character-image-preview');
  const context = canvas.getContext('2d');
  const zoom = select('character-image-zoom');
  const left = select('character-image-x');
  const top = select('character-image-y');
  const saveButton = select('save-character-image');
  const reset = select('reset-character-image');
  const status = select('character-image-status');

  let id, character, image;
  let ticket = 0;
  let saving = false;

  function render() {
    const { width, height } = canvas;
    context.clearRect(0, 0, width, height);
    saveButton.disabled = !image || saving;
    if (!image) return;
    const scale = Math.min(width / image.naturalWidth, height / image.naturalHeight) * Number(zoom.value) / 100;
    const drawWidth = image.naturalWidth * scale;
    const drawHeight = image.naturalHeight * scale;
    const x = (width - drawWidth) / 2 + width * Number(left.value) / 100;
    const y = height - drawHeight + height * Number(top.value) / 100;
    context.drawImage(image, x, y, drawWidth, drawHeight);
  }

  async function loadImage(source, emptyMessage) {
    const current = ++ticket;
    image = undefined;
    zoom.value = '100';
    left.value = top.value = '0';
    render();
    status.textContent = source ? '画像を読み込み中…' : emptyMessage;
    if (!source) return;
    const next = new Image();
    next.src = source;
    try {
      await next.decode();
      if (current !== ticket) return;
      image = next;
      status.textContent = '';
      render();
    } catch {
      if (current === ticket) status.textContent = '画像を読み込めませんでした。';
    }
  }

  function loadVariant() {
    file.value = '';
    const expression = picker.value;
    const path = character?.expressions?.[expression] ?? (expression === 'neutral' ? character?.portrait : undefined);
    reset.hidden = !path?.includes('?edit=');
    return loadImage(path, 'この表情の画像を選択してください。');
  }

  async function submit(remove) {
    if (saving || (!remove && !image)) return;
    const current = ticket;
    saving = true;
    picker.disabled = file.disabled = reset.disabled = true;
    render();
    status.textContent = '保存中…';
    try {
      const updated = await save(id, picker.value, remove ? null : canvas.toDataURL('image/png'));
      if (current !== ticket) return;
      character = updated;
      await loadVariant();
      if (ticket === current + 1) status.textContent = remove ? '画像の編集を取り消しました。' : '画像を保存しました。';
    } catch (error) {
      if (current === ticket) status.textContent = error.message;
    } finally {
      saving = false;
      picker.disabled = file.disabled = reset.disabled = false;
      render();
    }
  }

  panel.addEventListener('toggle', () => { if (panel.open) loadVariant(); });
  picker.addEventListener('change', loadVariant);
  for (const control of [zoom, left, top]) control.addEventListener('input', render);
  file.addEventListener('change', async () => {
    if (!file.files.length) return;
    const source = URL.createObjectURL(file.files[0]);
    try { await loadImage(source, ''); }
    finally { URL.revokeObjectURL(source); }
  });
  saveButton.addEventListener('click', () => submit(false));
  reset.addEventListener('click', () => submit(true));

  return {
    setCharacter(nextId, nextCharacter, labels) {
      ++ticket;
      id = nextId;
      character = nextCharacter;
      const expression = picker.value || 'neutral';
      picker.replaceChildren(...Object.entries(labels).map(([key, label]) =>
        new Option(label + (character?.expressions?.[key] ? '（登録済み）' : ''), key)));
      picker.value = expression;
      if (panel.open) loadVariant();
    },
  };
}
