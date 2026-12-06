import React from "react";
import { AbsoluteFill, Img, staticFile } from "remotion";

const cards=[
 {title:"01  /  THE QUESTION",bg:"#030306",line:"What if your computer…",visual:"text"},
 {title:"02  /  THE REVEAL",bg:"#0b0912",line:"Nimbus Kitty.",visual:"kitty"},
 {title:"03  /  IT SEES",bg:"#0c0d25",line:"Real app. Real page refs.",visual:"ui"},
 {title:"04  /  IT TYPES",bg:"#24150f",line:"A draft, ready to review.",visual:"form"},
 {title:"05  /  IT ASKS FIRST",bg:"#15121f",line:"Approve. Deny. Take over.",visual:"gate"},
 {title:"06  /  IT VERIFIES",bg:"#091911",line:"Checked before it reports.",visual:"checks"},
];

export const Storyboard:React.FC=()=> <AbsoluteFill style={{background:"#030305",padding:44,display:"grid",gridTemplateColumns:"repeat(3,1fr)",gridTemplateRows:"repeat(2,1fr)",gap:22,fontFamily:"Inter, sans-serif",color:"#f5f5f7"}}>
 {cards.map((c,i)=><div key={c.title} style={{position:"relative",overflow:"hidden",background:c.bg,borderRadius:16,border:"1px solid rgba(255,255,255,.12)"}}>
   <div style={{position:"absolute",top:22,left:25,fontSize:12,letterSpacing:".14em",color:"rgba(255,255,255,.52)"}}>{c.title}</div>
   {c.visual==="kitty"&&<Img src={staticFile("kitty/nimbus-kitty.svg")} style={{position:"absolute",width:190,height:190,objectFit:"contain",left:"50%",top:"48%",transform:"translate(-50%,-50%)",filter:"drop-shadow(0 0 30px rgba(180,167,245,.28))"}}/>}
   {c.visual==="ui"&&<div style={{position:"absolute",left:"10%",right:"10%",top:"27%",height:"54%",border:3,borderStyle:"solid",borderColor:"#35343e",borderRadius:12,overflow:"hidden",boxShadow:"0 18px 30px #0008"}}><Img src={staticFile("ui/desktop-chat-1440.png")} style={{width:"100%",height:"100%",objectFit:"cover"}}/><span style={{position:"absolute",left:"28%",top:"29%",border:"2px solid #d9d1ff",borderRadius:99,color:"#fff",padding:"7px 9px",background:"#8a7be0"}}>@e1</span></div>}
   {c.visual==="form"&&<div style={{position:"absolute",left:"15%",right:"15%",top:"34%",padding:23,borderRadius:14,background:"#fff1e8",color:"#281913",fontSize:21}}>Draft message <div style={{marginTop:12,borderBottom:"2px solid #e69d7e",paddingBottom:11}}>Quiet cabin by the lake<span style={{color:"#e69d7e"}}>▏</span></div></div>}
   {c.visual==="gate"&&<div style={{position:"absolute",left:"13%",right:"13%",top:"33%",padding:22,borderRadius:14,background:"rgba(41,38,52,.96)",border:"1px solid #6d6285",fontSize:19}}>Send this message?<div style={{display:"flex",gap:7,marginTop:17,fontSize:14}}>{["Approve","Deny","Take over"].map((x,j)=><span key={x} style={{padding:"8px 10px",borderRadius:8,background:j===0?"#b4a7f5":"#ffffff18",color:j===0?"#191622":"white"}}>{x}</span>)}</div></div>}
   {c.visual==="checks"&&<div style={{position:"absolute",left:"15%",right:"15%",top:"31%",fontSize:17}}>{["Page elements identified","Fields filled","Values checked"].map(x=><div key={x} style={{padding:"12px 0",borderBottom:"1px solid #ffffff20",color:"#d9f5e5"}}>✓　{x}</div>)}</div>}
   <div style={{position:"absolute",left:25,right:25,bottom:24,fontSize:22,fontWeight:600,letterSpacing:"-.03em",textAlign:"center"}}>{c.line}</div>
 </div>)}
</AbsoluteFill>;
