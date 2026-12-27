// Share a single worker across lazy-loaded cards. Only a small measurement
// bitmap crosses the thread boundary, never the full gallery image.
let worker;
let nextId = 0;
const pending = new Map();

function getWorker() {
  if (worker) return worker;
  worker = new Worker(new URL('./artwork-detection.worker.js', import.meta.url), {type:'module'});
  worker.onmessage = ({data:{id,result}}) => {
    pending.get(id)?.resolve(result);
    pending.delete(id);
  };
  worker.onerror = () => {
    worker.terminate();
    worker = null;
    pending.forEach(job=>job.reject());
    pending.clear();
  };
  return worker;
}

export async function measureLegacyImage(photo, targetRatio) {
  const scale = Math.min(1,480/Math.max(photo.naturalWidth,photo.naturalHeight));
  const canvas = document.createElement('canvas');
  const width = canvas.width = Math.max(1,Math.round(photo.naturalWidth*scale));
  const height = canvas.height = Math.max(1,Math.round(photo.naturalHeight*scale));
  const context = canvas.getContext('2d');
  context.drawImage(photo,0,0,width,height);
  const rgba = context.getImageData(0,0,width,height).data;
  const id = ++nextId;
  try {
    return await new Promise((resolve,reject)=>{
      const processor = getWorker();
      pending.set(id,{resolve,reject});
      processor.postMessage({id,rgba,width,height,targetRatio});
    });
  } catch {
    pending.delete(id);
    const {findArtworkCorners} = await import('./artwork-edges');
    return findArtworkCorners(rgba,width,height,targetRatio);
  }
}
