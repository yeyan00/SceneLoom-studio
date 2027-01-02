import {useLayoutEffect,useRef} from 'react';

// Preserve native input/IME handling. Only the frontmost dialog owns Tab and Escape.
export function useDialogFocus(id,close,busy){
  const ref=useRef(null),latest=useRef();
  latest.current={busy,close};
  useLayoutEffect(()=>{
    const root=ref.current;
    if(!id||!root)return;
    const previous=document.activeElement;
    const targets=()=>[...root.querySelectorAll('button,input,select,textarea,a[href],[tabindex]')]
      .filter(el=>el.tabIndex>=0&&!el.matches(':disabled')&&el.getClientRects().length);
    if(!root.contains(previous))(targets()[0]||root).focus({preventScroll:true});
    function key(event){
      if(event.defaultPrevented||event.isComposing||[...document.querySelectorAll('[role=dialog]')].at(-1)!==root)return;
      if(event.key==='Escape'){
        event.preventDefault();event.stopPropagation();
        if(!latest.current.busy&&!event.repeat)latest.current.close();
      }else if(event.key==='Tab'){
        const items=targets(),pos=items.indexOf(document.activeElement);
        if(pos<0||(event.shiftKey?pos===0:pos===items.length-1)){
          event.preventDefault();(items.at(event.shiftKey?-1:0)||root).focus();
        }
      }
    }
    document.addEventListener('keydown',key);
    return ()=>{
      document.removeEventListener('keydown',key);
      if(previous?.isConnected&&!root.contains(previous))previous.focus({preventScroll:true});
    };
  },[id]);
  return ref;
}
