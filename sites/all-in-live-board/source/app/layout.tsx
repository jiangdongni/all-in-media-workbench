import type { Metadata } from 'next';
import './globals.css';
export const metadata:Metadata={title:'ALL IN · 自媒体数据看板',description:'跨平台数据，一眼看清。自有账号与同行作品的只读数据看板。'};
export default function RootLayout({children}:{children:React.ReactNode}){return <html lang="zh-CN"><body>{children}</body></html>}
