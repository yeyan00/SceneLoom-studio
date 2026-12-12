import React, { useState } from "react";

export function RecentWork({
  recent,
  onOpen,
  onChange,
  busy,
  t,
  compact = false,
}) {
  const [expanded, setExpanded] = useState({});
  return (
    <div className={`recent-work ${compact ? "compact" : ""}`}>
      {[
        ["projects", "最近项目"],
        ["data", "最近数据"],
      ].map(([group, label]) => (
        <section key={group} data-recent-group={group}>
          <header>
            <strong>
              {t(label)}{" "}
              <span className="recent-count">{recent[group]?.length || 0}</span>
            </strong>
            <button
              disabled={busy || !recent[group]?.length}
              onClick={() => onChange({ action: "clear", group })}
            >
              {t("清空记录")}
            </button>
          </header>
          {!recent[group]?.length && <p>{t("暂无记录")}</p>}
          <div
            className="recent-list"
            id={`recent-${compact ? "menu" : "start"}-${group}`}
          >
            {(recent[group] || [])
              .slice(0, compact || expanded[group] ? 10 : 5)
              .map((entry) => (
                <div
                  className={`recent-entry${entry.missing ? " missing" : ""}`}
                  key={entry.path}
                >
                  <button
                    disabled={busy}
                    title={`${entry.path.split(/[\\/]/).at(-1)}\n${entry.path}`}
                    className="recent-open"
                    onClick={() => onOpen(entry.path, entry.type)}
                  >
                    <strong dir="auto">
                      {entry.path.split(/[\\/]/).at(-1)}
                    </strong>
                    <small className="recent-type">
                      {entry.missing
                        ? t("文件不存在，请重新定位")
                        : t(
                            entry.type === "project"
                              ? "项目"
                              : entry.type === "pointcloud"
                                ? "点云"
                                : entry.type === "gaussian"
                                  ? "3DGS"
                                  : entry.type === "tiles"
                                    ? "3D Tiles"
                                    : "数据",
                          )}
                    </small>
                    <small className="recent-path" title={entry.path}>
                      {entry.path}
                    </small>
                  </button>
                  {entry.missing && (
                    <button
                      disabled={busy}
                      title={t("重新定位")}
                      onClick={() => onOpen("", entry.type)}
                    >
                      {t("定位")}
                    </button>
                  )}
                  <button
                    disabled={busy}
                    title={t("移除此项")}
                    className="recent-remove"
                    aria-label={`${t("移除此项")} ${entry.path}`}
                    onClick={() =>
                      onChange({ action: "remove", group, path: entry.path })
                    }
                  >
                    ×
                  </button>
                </div>
              ))}
          </div>
          {!compact && recent[group]?.length > 5 && (
            <button
              className="recent-expand"
              aria-expanded={!!expanded[group]}
              aria-controls={`recent-start-${group}`}
              onClick={() =>
                setExpanded((previous) => ({
                  ...previous,
                  [group]: !previous[group],
                }))
              }
            >
              {t(expanded[group] ? "收起列表" : "查看全部")} (
              {expanded[group] ? 5 : recent[group].length})
            </button>
          )}
        </section>
      ))}
    </div>
  );
}
