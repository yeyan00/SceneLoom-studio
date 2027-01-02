import {useDialogFocus} from '../components/useDialogFocus.js';
import React from "react";
import { desktop, pickProjectDestination } from "../desktop.js";

export function CloseProjectDialog({
  t,
  destination,
  setDestination,
  needsDestination,
  pendingSelection,
  gaussianDirty,
  busy,
  onSave,
  onDiscard,
  onCancel,
  onError,
}) {
  const ref = useDialogFocus(true, onCancel, busy);
  return (
    <div className="modal-backdrop">
      <section
        ref={ref} tabIndex={-1}
        className="modal"
        role="dialog"
        aria-modal="true"
        aria-label={t("保存工程后关闭")}
      >
        <h2>{t("保存工程后关闭")}</h2>
        <p>{t("当前工程有未保存的内容，是否保存后再关闭软件？")}</p>
        {pendingSelection && (
          <p>
            {t("待应用选区会随工程保存，下次打开可继续应用分类。")}
          </p>
        )}
        {gaussianDirty && (
          <p>{t("请先在对应视图保存未保存的 GS 工程，再保存并关闭。")}</p>
        )}
        {needsDestination && (
          <>
            <label>
              {t("项目文件路径")}
              <input
                aria-label={t("项目文件路径")}
                value={destination}
                disabled={busy}
                onChange={(e) => setDestination(e.target.value)}
                placeholder="workspace.sceneloom.json"
              />
            </label>
            {desktop && (
              <button
                disabled={busy}
                onClick={async () => {
                  try {
                    const file = await pickProjectDestination();
                    if (file) setDestination(file);
                  } catch (e) {
                    onError(e);
                  }
                }}
              >
                {t("选择保存位置")}
              </button>
            )}
          </>
        )}
        <div className="modal-actions">
          <button disabled={busy} onClick={onCancel}>
            {t("取消")}
          </button>
          <button disabled={busy} onClick={onDiscard}>
            {t("放弃修改并关闭")}
          </button>
          <button
            className="primary"
            disabled={
              busy || gaussianDirty || (needsDestination && !destination.trim())
            }
            onClick={onSave}
          >
            {t(busy ? "正在保存…" : "保存并关闭")}
          </button>
        </div>
      </section>
    </div>
  );
}
