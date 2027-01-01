import React from 'react'
import {createRoot} from 'react-dom/client'
import {App} from 'antd'
import {QueryClient, QueryClientProvider} from '@tanstack/react-query'
import '@/styles/globals.css'
import i18n from '@/i18n'
import EditorPage from '@/pages/editor'
import {useEditorShortcutStore} from '@/pages/editor/editor-shortcuts'
import {useEditorSessionStore as ses} from '@/stores/use-editor-session-store'
window.ses=ses
if(location.search.includes('mixed')){
 const video={id:'a',itemId:'mv',track:'V1',start:0,duration:180,inPoint:0}
 const captions=[{id:'logo',track:'C2',text:'alpha.png',imageId:'png',start:4,end:60,transform:{x:0.2,y:0.1,scale:0.4,opacity:0.8}},
 {id:'txt',track:'C1',text:'a line',start:4,end:50},{id:'fixed',track:'C3',text:'locked',start:0,end:120}]
 const timeline={id:'test',name:'caption test',captions,captionTracks:[{id:'C1'},{id:'C2'},{id:'C3',locked:true}],clips:[video],playhead:20}
 ses.getState().setSession({timelines:[timeline],activeTimelineId:timeline.id,clips:timeline.clips,playhead:20,items:[{id:'mv',importKind:'video',kind:'file',name:'sample',title:'sample',shot:'a',url:'/__caption_keys/motion.mp4'},{id:'png',importKind:'image',kind:'file',name:'alpha.png',title:'logo',shot:'b',url:'/__caption_keys/alpha.png'}]})
}
window.keys=useEditorShortcutStore
window.lang=i18n
createRoot(document.getElementById('root')).render(<QueryClientProvider client={new QueryClient()}><App style={{height:'100%'}}><EditorPage/></App></QueryClientProvider>)
