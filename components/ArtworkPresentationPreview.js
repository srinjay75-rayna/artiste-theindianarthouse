"use client";

import FrameVisualizer from '@/components/FrameVisualizer';

function readDimensions(value) {
  const match = String(value || '').match(/(\d+(?:\.\d+)?)\s*[×xX]\s*(\d+(?:\.\d+)?)/);
  return match ? { width: Number(match[1]), height: Number(match[2]) } : {};
}

export default function ArtworkPresentationPreview({ image, title, dimensions, mode = 'unframed', frameFinish = null, presentationFormat = '', isOriginalPainting = false, cleanCropBox = null }) {
  if (!image) return null;
  const size = readDimensions(dimensions);
  const formats = { unframed: 'only_print', framed: 'print_1_frame', margin_2_frame_1: 'margin_2_frame', photograph: 'only_print' };
  return <div className="mt-4"><FrameVisualizer image={image} title={title} grade={2} frameFinish={frameFinish} presentationFormat={presentationFormat || formats[mode] || 'only_print'} substrateLabel={mode === 'photograph' ? 'Fine-art photograph' : 'Original painting'} sizeLabel={dimensions || ''} customWidth={size.width || null} customHeight={size.height || null} isOriginalPainting={isOriginalPainting} cleanCropBox={cleanCropBox} /></div>;
}
