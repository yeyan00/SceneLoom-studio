import React from "react";
import {
  Crosshair,
  Ruler,
  Route,
  ArrowUpDown,
  Pentagon,
  Triangle,
  Box,
} from "lucide-react";
import { RibbonButton } from "../components/Ribbon.jsx";
export const measurementTools = [
  ["point", "点坐标", Crosshair],
  ["distance", "直线测距", Ruler],
  ["polyline", "多段线测距", Route],
  ["height", "测高", ArrowUpDown],
  ["area", "面积", Pentagon],
  ["angle", "角度", Triangle],
  ["volume", "体积", Box],
];
export function MeasurementRibbon({ tool, onTool, disabled, onResults, t }) {
  return (
    <div className="ribbon-group">
      <div className="ribbon-actions">
        {measurementTools.map(([id, label, Icon]) => (
          <RibbonButton
            key={id}
            large
            icon={Icon}
            disabled={disabled}
            className={tool === `measure-${id}` ? "selected" : ""}
            aria-pressed={tool === `measure-${id}`}
            onClick={() => onTool(`measure-${id}`)}
          >
            {t(label)}
          </RibbonButton>
        ))}
        <RibbonButton large icon={Ruler} disabled={disabled} onClick={onResults}>
          {t("测量结果")}
        </RibbonButton>
      </div>
    </div>
  );
}
