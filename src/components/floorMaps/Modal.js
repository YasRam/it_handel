import React, { useEffect, useRef } from 'react';

/** Accessible dialog: focuses the first field, closes on Escape or backdrop click. */
function Modal({ title, children, onClose, footer, wide = false }) {
  const boxRef = useRef(null);
  useEffect(() => {
    const first = boxRef.current?.querySelector('input:not([type=checkbox]), select, textarea, button');
    first?.focus();
    const onKey = (e) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="fm-overlay" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div ref={boxRef} className={`fm-modal${wide ? ' is-wide' : ''}`} role="dialog" aria-modal="true" aria-label={title}>
        <h3>{title}</h3>
        <div className="fm-modal-body">{children}</div>
        {footer && <div className="fm-modal-footer">{footer}</div>}
      </div>
    </div>
  );
}

export default Modal;
