import "./mascot-management.css";

export default function MascotManagement() {
  return (
    <section className="mascot-management" aria-labelledby="mascot-management-title">
      <header className="founder-overview-heading">
        <p className="founder-overview-kicker">FOUNDER ONLY</p>
        <h2 id="mascot-management-title">Mascot Folder</h2>
        <p>The Founder and GameBattles mascot artwork.</p>
      </header>
      <div className="mascot-preview-grid">
        <figure className="mascot-preview">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/mascot-founder-hd.webp" alt="Hooded Founder mascot" width="3072" height="3612" />
          <figcaption>Founder mascot</figcaption>
          <a href="/mascot-founder-hd.webp" download>Download HD artwork</a>
        </figure>
        <figure className="mascot-preview">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/mascot-gamebattles-hd.webp" alt="GameBattles ghost mascot" width="3072" height="3588" />
          <figcaption>GameBattles mascot</figcaption>
          <a href="/mascot-gamebattles-hd.webp" download>Download HD artwork</a>
        </figure>
      </div>
    </section>
  );
}
