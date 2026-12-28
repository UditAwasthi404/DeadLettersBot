import { type ComponentProps, memo } from "react";
import { DuoSidebar } from "../../components/DuoSidebar.tsx";
import { sidebarRenders } from "../chat/render-probe.ts";

type SidebarProps = ComponentProps<typeof DuoSidebar>;

function SidebarView(props: SidebarProps) {
  sidebarRenders.count += 1;
  return <DuoSidebar {...props} />;
}

export const Sidebar = memo(SidebarView);
