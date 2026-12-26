async function isolateExistingPaintingBackgrounds() {
  if (cropIsolationBusy) return;
  const pending = originalPaintings.filter((painting) => !painting.clean_crop_box);
  if (!pending.length) {
    setNotice('All original paintings already have saved AI crop coordinates.');
    setError('');
    return;
  }
  setCropIsolationBusy(true);
  setError('');
  setNotice('');
  let completed = 0;
  let failed = 0;
  let firstError = '';

  const batchSize = 5;
  for (let index = 0; index < pending.length; index += batchSize) {
    const chunk = pending.slice(index, index + batchSize);
    await Promise.all(chunk.map(async (painting) => {
      try {
        await request('/api/paintings/detect-artwork-box', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ paintingId: painting.id }),
        });
        completed += 1;
      } catch (isolationError) {
        failed += 1;
        if (!firstError) firstError = isolationError?.message || 'Unknown error';
      }
    }));
    setNotice(`Isolating paintings… ${completed + failed} / ${pending.length} (${completed} saved)`);
  }

  setCropIsolationBusy(false);
  setNotice(`AI artwork isolation finished: ${completed} saved, ${failed} failed, across ${pending.length} existing painting(s).${firstError ? ` Reason: ${firstError}` : ''}`);
  setRefreshVersion((version) => version + 1);
}
