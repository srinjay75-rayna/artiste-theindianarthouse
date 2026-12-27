import {findArtworkCorners} from './artwork-edges';

self.onmessage = ({data:{id,rgba,width,height,targetRatio}}) => {
  self.postMessage({id,result:findArtworkCorners(rgba,width,height,targetRatio)});
};
