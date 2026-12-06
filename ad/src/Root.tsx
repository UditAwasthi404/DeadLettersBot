import React from "react";
import { Composition } from "remotion";
import { NimbusAd } from "./scenes/NimbusAd";
import { SocialCut } from "./scenes/SocialCut";
import { Storyboard } from "./Storyboard";

export const RemotionRoot:React.FC=()=> <>
 <Composition id="NimbusKitty4K" component={NimbusAd} width={3840} height={2160} fps={60} durationInFrames={3600}/>
 <Composition id="NimbusKitty1080" component={NimbusAd} width={1920} height={1080} fps={60} durationInFrames={3600}/>
 <Composition id="NimbusKittyVertical" component={NimbusAd} width={1080} height={1920} fps={60} durationInFrames={3600}/>
 <Composition id="NimbusKittySocial15" component={SocialCut} width={1080} height={1920} fps={60} durationInFrames={900}/>
 <Composition id="Storyboard" component={Storyboard} width={1920} height={1080} fps={30} durationInFrames={1}/>
</>;
