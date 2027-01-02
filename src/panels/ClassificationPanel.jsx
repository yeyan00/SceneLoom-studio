import React, { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Check, Tags, Plus, Pin, ExternalLink, X, Eye, EyeOff } from "lucide-react";
import { LAS_LABEL_SET_ID, matchesClass } from "../../shared/label-sets.mjs";

export function ClassificationPanel({
  floating,
  visible,
  onFloat,
  onClose,
  labelSet,
  classes,
  hiddenClasses,
  onHiddenClasses,
  category,
  onCategory,
  onColor,
  query,
  onQuery,
  onLabels,
  t,
}) {
  const [position, setPosition] = useState({
    x: Math.max(8, window.innerWidth - 330),
    y: 150,
  });
  const drag = useRef();
  const sweep = useRef(null);
  const [previous, setPrevious] = useState(null);
  const ids=Array.from({length:256},(_,id)=>id);
  function isolate(id) {
    setPrevious(previous ?? hiddenClasses);
    onHiddenClasses(ids.filter(value=>value!==id));
  }
  const hidden=new Set(hiddenClasses);
  const target=classes.find(c=>c.id===category);
  const matches=classes.filter(c=>matchesClass(c,query));
  function toggle(id,alt) {
    if (alt) {
      if (previous && hidden.size===255 && !hidden.has(id)) {
        onHiddenClasses(previous);
        setPrevious(null);
      } else isolate(id);
      return;
    }
    onHiddenClasses(hidden.has(id)?hiddenClasses.filter(k=>k!==id):[...hiddenClasses,id].sort((a,b)=>a-b));
  }
  function startSweep(e,index) {
    if(e.button!==0 || !e.isPrimary || e.altKey)return;
    e.currentTarget.setPointerCapture(e.pointerId);
    sweep.current={pointer:e.pointerId,index,hide:!hidden.has(matches[index].id),ids:new Set(hidden),moved:false};
  }
  function moveSweep(e) {
    const s=sweep.current;
    if(!s || s.pointer!==e.pointerId || !(e.buttons&1))return;
    const row=document.elementFromPoint(e.clientX,e.clientY)?.closest('.class-option');
    if(!row || row.parentElement!==e.currentTarget.closest('.class-list'))return;
    const index=Number(row.dataset.index);
    if(index===s.index)return;
    // Include skipped rows even when the browser coalesces pointer moves.
    for(let i=Math.min(index,s.index);i<=Math.max(index,s.index);i++) {
      const id=matches[i].id;
      if(s.hide)s.ids.add(id);else s.ids.delete(id);
    }
    s.index=index;s.moved=true;
    onHiddenClasses([...s.ids].sort((a,b)=>a-b));
  }
  const clamp = (p) => ({
    x: Math.max(
      8,
      Math.min(
        window.innerWidth - Math.min(300, window.innerWidth - 16) - 8,
        p.x,
      ),
    ),
    y: Math.max(
      8,
      Math.min(
        window.innerHeight -
          Math.min(520, Math.max(160, window.innerHeight - 180)) -
          8,
        p.y,
      ),
    ),
  });
  useEffect(() => {
    const resize = () => setPosition((p) => clamp(p));
    window.addEventListener("resize", resize);
    return () => window.removeEventListener("resize", resize);
  }, []);
  const content = (
    <section
      data-testid="pointcloud-classes"
      className={
        "classification-panel " + (floating ? "classification-floating" : "")
      }
      hidden={!visible}
      role="region"
      aria-label={t("点云分类面板")}
      style={floating ? { left: position.x, top: position.y } : undefined}
    >
      <div
        className="classification-heading"
        onPointerDown={(e) => {
          if (!floating || e.button !== 0 || e.target.closest("button")) return;
          drag.current = {
            x: e.clientX - position.x,
            y: e.clientY - position.y,
          };
          e.currentTarget.setPointerCapture(e.pointerId);
          e.preventDefault();
        }}
        onPointerMove={(e) => {
          if (drag.current)
            setPosition(
              clamp({
                x: e.clientX - drag.current.x,
                y: e.clientY - drag.current.y,
              }),
            );
        }}
        onPointerUp={() => {
          drag.current = null;
        }}
        onPointerCancel={() => {
          drag.current = null;
        }}
      >
        <strong>
          <Tags size={15} />
          {t(floating ? "点云分类" : "选择目标类别")}
        </strong>
        <button
          title={t("管理标签集")}
          aria-label={t("管理分类标签集")}
          onClick={onLabels}
        >
          <Plus size={15} />
        </button>
        <button
          title={t(floating ? "停靠分类面板" : "悬浮分类面板")}
          aria-label={t(floating ? "停靠分类面板" : "悬浮分类面板")}
          onClick={() => onFloat(!floating)}
        >
          {floating ? <Pin size={15} /> : <ExternalLink size={15} />}
        </button>
        {floating && (
          <button
            title={t("关闭点云分类面板")}
            aria-label={t("关闭点云分类面板")}
            onClick={onClose}
          >
            <X size={15} />
          </button>
        )}
      </div>
      <button
        className="label-set-summary"
        title={labelSet.name}
        onClick={onLabels}
      >
        <Tags size={13} />
        <span>{labelSet.name}</span>
        <small>v{labelSet.version}</small>
      </button>
      <input
        className="class-search"
        aria-label={t("搜索点云类别")}
        placeholder={t("名称、别名或 ID")}
        value={query}
        onChange={(e) => onQuery(e.target.value)}
      />
      <div className="class-list">
        {!matches.length&&<p role="status">{t('未找到匹配的类别')}</p>}
        {matches.map((c,index)=>(
          <div key={c.id} data-index={index} className="class-option" onContextMenu={e=>{e.preventDefault();isolate(c.id);}}>
            <input type="checkbox" className="class-eye" checked={!hidden.has(c.id)} aria-label={`${t('显示类别')} ${c.id}`}
              title={`${t('隐藏类别不参与拾取与编辑')} · ${t('上下拖动批量显隐，Alt+单击隔离或恢复')}`}
              onPointerDown={e=>{sweep.current=null;startSweep(e,index);}} onPointerMove={moveSweep}
              onPointerCancel={()=>{sweep.current=null;}}
              onChange={e=>{
                const dragged=sweep.current?.moved && e.nativeEvent.detail>0;
                sweep.current=null;
                if(!dragged)toggle(c.id,e.nativeEvent.altKey);
              }}/>
            {hidden.has(c.id)?<EyeOff aria-hidden size={16}/>:<Eye aria-hidden size={16}/>}
            <input type="color" className="class-swatch" value={c.color} disabled={!!c.undefined}
              aria-label={`${t('类别颜色')} ${c.id}`}
              title={labelSet.id===LAS_LABEL_SET_ID?t('修改颜色将创建工程标签集副本'):t('类别颜色')}
              onChange={e=>onColor(c.id,e.target.value)}/>
            <button
              title={`${[c.name, ...(c.aliases || [])].join(' / ')} · ${t('右键仅显示此类别')}`}
              disabled={!!c.reserved}
              className={category === c.id ? "active" : ""}
              aria-pressed={category === c.id}
              onClick={() => (c.undefined ? onLabels() : onCategory(c.id))}
            >
              <span>
                <strong>{c.name}</strong>
                {c.undefined && <em>{t("未定义")}</em>}
              </span>
              <small>{c.id}</small>
              {category === c.id && <Check size={13} />}
            </button>
          </div>
          ))}
      </div>
      <div className="class-target-summary" title={t('矩形、多边形和画刷先组合选区，点击应用分类后写入类别。')}>
        <strong>{t('目标类别：{0}（{1}）',{0:target?.name||category,1:category})}</strong>
        {hidden.has(category)&&<span>{t('目标类别已隐藏')}</span>}
        <div><button onClick={()=>{setPrevious(null);onHiddenClasses([]);}} disabled={!hidden.size}>{t('全部显示')}</button>
        <button onClick={()=>onHiddenClasses(ids.filter(id=>!hidden.has(id)))}>{t('反转显示')}</button>
        <button title={t('仅显示目标类别')} aria-label={t('仅显示目标类别')} onClick={()=>isolate(category)}>{t('仅目标类')}</button>
        {previous && <button onClick={()=>{onHiddenClasses(previous);setPrevious(null);}}>{t('恢复隔离前显示')}</button>}</div>
      </div>
    </section>
  );
  return floating ? createPortal(content, document.body) : content;
}
