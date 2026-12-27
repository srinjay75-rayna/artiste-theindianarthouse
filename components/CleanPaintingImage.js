'use client';

/**
 * Displays an original painting in a museum-style mat without applying a
 * viewport crop, zoom, transform, or aspect-ratio override. Existing cropBox
 * values remain accepted for caller compatibility, but the original image
 * is always rendered in full.
 */
export default function CleanPaintingImage({
  src,
  alt = 'Original painting',
  className = '',
  imageClassName = '',
  onClick,
  onError,
  style = {},
}) {
  if (!src) return null;

  const preventContextMenu = (event) => event.preventDefault();

  const stageStyle = {
    position: 'relative',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    width: '100%',
    minWidth: 0,
    height: 'auto',
    boxSizing: 'border-box',
    padding: 'clamp(16px, 2vw, 20px)',
    borderRadius: '5px',
    overflow: 'visible',
    background: '#EDE6D8',
    boxShadow: 'inset 0 0 0 1px rgba(255,255,255,.72), 0 12px 28px rgba(49,39,27,.16), 0 3px 8px rgba(49,39,27,.10)',
    ...style,
  };

  const matStyle = {
    position: 'relative',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    width: '100%',
    minWidth: 0,
    height: 'auto',
    boxSizing: 'border-box',
    padding: 'clamp(5px, 1.5%, 10px)',
    border: '1px solid rgba(165, 145, 113, .42)',
    background: 'linear-gradient(135deg, #FCFAF4 0%, #F5F0E5 100%)',
    boxShadow: '0 0 0 2px rgba(255,255,255,.62), 0 2px 4px rgba(48,38,26,.10), 0 15px 24px rgba(48,38,26,.18)',
  };

  return (
    <div
      className={`museum-painting-stage ${className}`}
      onClick={onClick}
      onContextMenu={preventContextMenu}
      style={stageStyle}
    >
      <div className="museum-painting-mat" style={matStyle}>
        <img
          src={src}
          alt={alt}
          draggable={false}
          onError={onError}
          onContextMenu={preventContextMenu}
          className={`block ${imageClassName}`}
          style={{
            display: 'block',
            width: '100%',
            height: 'auto',
            maxWidth: '100%',
            objectFit: 'contain',
            userSelect: 'none',
            WebkitUserDrag: 'none',
            WebkitTouchCallout: 'none',
          }}
        />
      </div>
    </div>
  );
}
