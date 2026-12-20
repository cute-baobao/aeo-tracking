import { createRootRoute,HeadContent,Scripts,Outlet } from '@tanstack/react-router';
import { QueryClient,QueryClientProvider } from '@tanstack/react-query';
import { useState,type ReactNode } from 'react';
import { Layout } from '../ui';
import css from '../style.css?url';
export const Route=createRootRoute({
  head:()=>({meta:[{charSet:'utf-8'},{name:'viewport',content:'width=device-width, initial-scale=1'},{title:'HyNote · AEO Tracking'}],links:[{rel:'stylesheet',href:css}]}),
  component:Root,
});
function Root(){
  const [client]=useState(()=>new QueryClient({defaultOptions:{queries:{retry:false,refetchOnWindowFocus:false,staleTime:15000},mutations:{retry:false}}}));
  return <Document><QueryClientProvider client={client}><Layout><Outlet/></Layout></QueryClientProvider></Document>
}
function Document({children}:{children:ReactNode}){return <html lang="zh-CN"><head><HeadContent/></head><body>{children}<Scripts/></body></html>}
