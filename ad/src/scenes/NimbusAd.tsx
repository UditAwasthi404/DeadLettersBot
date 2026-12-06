import React from "react";
import { Audio, interpolate, useCurrentFrame, staticFile } from "remotion";
import { TransitionSeries, springTiming } from "@remotion/transitions";
import { fade } from "@remotion/transitions/fade";
import { cuts, theme } from "../theme";
import { ColdOpen } from "./ColdOpen";
import { Reveal } from "./Reveal";
import { ItSees } from "./ItSees";
import { ItTypes } from "./ItTypes";
import { ItAsks } from "./ItAsks";
import { ItChecks } from "./ItChecks";
import { ItLives } from "./ItLives";
import { Finale } from "./Finale";
import { Grain } from "../components/SceneBase";

export const NimbusAd: React.FC = () => {
  const frame=useCurrentFrame();
  const audioVolume=(f:number)=>interpolate(f,[0,80,3480,3600],[0,.55,.55,0],{extrapolateLeft:"clamp",extrapolateRight:"clamp"});
  return <>
    <TransitionSeries>
      <TransitionSeries.Sequence durationInFrames={cuts.cold}><ColdOpen/></TransitionSeries.Sequence>
      <TransitionSeries.Transition presentation={fade()} timing={springTiming({durationInFrames:theme.transitionFrames,config:{damping:24,stiffness:115,mass:.75}})}/>
      <TransitionSeries.Sequence durationInFrames={cuts.reveal}><Reveal/></TransitionSeries.Sequence>
      <TransitionSeries.Transition presentation={fade()} timing={springTiming({durationInFrames:theme.transitionFrames,config:{damping:24,stiffness:115,mass:.75}})}/>
      <TransitionSeries.Sequence durationInFrames={cuts.chapter}><ItSees/></TransitionSeries.Sequence>
      <TransitionSeries.Transition presentation={fade()} timing={springTiming({durationInFrames:theme.transitionFrames,config:{damping:24,stiffness:115,mass:.75}})}/>
      <TransitionSeries.Sequence durationInFrames={cuts.chapter}><ItTypes/></TransitionSeries.Sequence>
      <TransitionSeries.Transition presentation={fade()} timing={springTiming({durationInFrames:theme.transitionFrames,config:{damping:24,stiffness:115,mass:.75}})}/>
      <TransitionSeries.Sequence durationInFrames={cuts.chapter}><ItAsks/></TransitionSeries.Sequence>
      <TransitionSeries.Transition presentation={fade()} timing={springTiming({durationInFrames:theme.transitionFrames,config:{damping:24,stiffness:115,mass:.75}})}/>
      <TransitionSeries.Sequence durationInFrames={cuts.chapter}><ItChecks/></TransitionSeries.Sequence>
      <TransitionSeries.Transition presentation={fade()} timing={springTiming({durationInFrames:theme.transitionFrames,config:{damping:24,stiffness:115,mass:.75}})}/>
      <TransitionSeries.Sequence durationInFrames={cuts.chapter}><ItLives/></TransitionSeries.Sequence>
      <TransitionSeries.Transition presentation={fade()} timing={springTiming({durationInFrames:theme.transitionFrames,config:{damping:24,stiffness:115,mass:.75}})}/>
      <TransitionSeries.Sequence durationInFrames={cuts.finale}><Finale/></TransitionSeries.Sequence>
    </TransitionSeries>
    <Audio src={staticFile("audio/nimbus-bed.wav")} volume={audioVolume}/>
    <Grain />
    <span style={{position:"absolute",fontSize:0,pointerEvents:"none"}}>{frame}</span>
  </>;
};
