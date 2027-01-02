import React, { useEffect, useRef, useState } from 'react';
import { getCurrentWebview } from '@tauri-apps/api/webview';

// Subscribe once per window. Always use the current project and modal state.
export function DesktopDrop({ blocked, onPath, onNotice, t }) {
  const latest = useRef(null);
  latest.current = { blocked, onPath, onNotice };
  const [drag, setDrag] = useState(null);
  useEffect(() => {
    let disposed = false, off, opening = false;
    const listen = getCurrentWebview().onDragDropEvent(async ({ payload }) => {
      if (disposed || payload.type === 'over') return;
      const current = latest.current;
      const paths = payload.paths || [];
      const message = opening || current.blocked || document.querySelector('dialog[open], [role="menu"], [role="dialog"]')
        ? '请先完成当前操作，再拖入数据'
        : paths.length !== 1 || !paths[0] ? '请一次拖入一个工程、数据文件或文件夹' : '';
      if (payload.type === 'enter') {
        setDrag(message || '松开鼠标打开工程或数据');
        return;
      }
      setDrag(null);
      if (payload.type !== 'drop') return;
      if (message) return current.onNotice(message);
      opening = true;
      try { await current.onPath(paths[0]); }
      finally { opening = false; }
    });
    listen.then(unlisten => {
      if (disposed) unlisten();
      else off = unlisten;
    }).catch(() => {
      if (!disposed) latest.current.onNotice('拖放不可用，请使用“打开数据”');
    });
    return () => { disposed = true; off?.(); };
  }, []);
  return drag && <div className="desktop-drop" role="status"><span>{t(drag)}</span></div>;
}
