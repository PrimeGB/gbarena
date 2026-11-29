import Image from "next/image";

export default function CompactTopBar() {
  return (
    <>
      <style>{`
        .gb-compact-top-bar{box-sizing:border-box;flex:none;min-height:42px;background:linear-gradient(to bottom,#8b0000,#3b0000);border-bottom:1px solid #b32222;display:flex;align-items:center;justify-content:space-between;gap:16px;padding:4px 14px;font-family:Tahoma,Verdana,Arial,sans-serif;}
        .gb-compact-top-bar a{color:#fff;font-size:12px;font-weight:bold;text-transform:uppercase;text-decoration:none;white-space:nowrap;}
        .gb-compact-top-bar a:hover,.gb-compact-top-bar a:focus-visible{color:#ffdc81;}
        .gb-compact-brand{display:inline-flex;align-items:center;gap:8px;min-width:0;letter-spacing:.04em;}
        .gb-compact-brand img{width:32px;height:32px;object-fit:contain;flex:none;}
        .gb-compact-links{display:flex;align-items:center;gap:18px;}
        @media(max-width:768px){.gb-compact-top-bar{min-height:42px;padding:4px 12px}.gb-compact-links{display:none;}}
      `}</style>
      <nav className="gb-compact-top-bar" aria-label="Quick links">
        <a className="gb-compact-brand" href="/home" aria-label="GameBattles home">
          <Image src="/logo-emblem.png" alt="" width={32} height={32} />
          <span>GameBattles</span>
        </a>
        <div className="gb-compact-links">
          {/* Full navigation preserves beforeunload warnings on unsaved forms. */}
          <a href="/home">Home</a>
          <a href="/seasons">Seasons</a>
          {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
          <a href="/tournaments">Tournaments</a>
          {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
          <a href="/profile">Profile</a>
          {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
          <a href="/forums">Forums</a>
        </div>
      </nav>
    </>
  );
}
