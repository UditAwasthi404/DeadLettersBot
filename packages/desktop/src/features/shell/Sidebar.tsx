import { type ComponentProps, memo } from "react";
import { BotRail } from "../../components/BotRail.tsx";
import { sidebarRenders } from "../chat/render-probe.ts";

type SidebarProps = ComponentProps<typeof BotRail>;

function SidebarView(props: SidebarProps) {
  sidebarRenders.count += 1;
  return <BotRail {...props} />;
}

export const Sidebar = memo(SidebarView);
