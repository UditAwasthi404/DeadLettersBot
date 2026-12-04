import type * as React from "react";
import { ContourField } from "../design/ContourField.tsx";

export function PanelHeader({
  title,
  subtitle,
  children,
}: {
  title: React.ReactNode;
  subtitle?: React.ReactNode;
  children?: React.ReactNode;
}) {
  return (
    <div className="memory-toolbar">
      <div className="panel-heading">
        <ContourField variant="card" accent="olive" seed={42} className="panel-heading-contour" />
        <h2>{title}</h2>
        {subtitle && <p className="page-subtitle">{subtitle}</p>}
      </div>
      {children && <div className="panel-actions">{children}</div>}
    </div>
  );
}
