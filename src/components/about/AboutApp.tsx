import { useEffect, useState } from "react";
import { getVersion } from "@tauri-apps/api/app";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { CloseIcon, TomatoIcon } from "../panel/icons";
import "../../styles/about.css";

const PRODUCT = "团子番茄";
const AUTHOR = "乐皮ai";

export function AboutApp() {
  const [version, setVersion] = useState("0.2.0");

  useEffect(() => {
    void getVersion()
      .then(setVersion)
      .catch(() => {
        /* 读不到版本时保留默认值 */
      });
  }, []);

  const close = () => {
    void getCurrentWindow().hide();
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return (
    <div className="about-root">
      <div className="about-shell">
        <div className="about-aurora" />
        <header className="about-head" data-tauri-drag-region>
          <span className="about-head-title" data-tauri-drag-region>
            关于 {PRODUCT}
          </span>
          <button className="about-close" onClick={close} title="关闭">
            <CloseIcon />
          </button>
        </header>

        <div className="about-body">
          <div className="about-logo">
            <TomatoIcon size={40} />
          </div>
          <h1 className="about-name">{PRODUCT}</h1>
          <p className="about-en">MOCHI FOCUS · 桌面宠物番茄钟</p>

          <dl className="about-meta">
            <div>
              <dt>版本</dt>
              <dd>v{version}</dd>
            </div>
            <div>
              <dt>作者</dt>
              <dd className="about-author">{AUTHOR} 出品</dd>
            </div>
            <div>
              <dt>平台</dt>
              <dd>Windows 10 / 11</dd>
            </div>
          </dl>

          <p className="about-desc">
            愿每一次专注，都有团子陪着你。
            <br />
            数据保存在本机，离线也能用。
          </p>
        </div>

        <footer className="about-foot">
          <span>© 2026 {AUTHOR}</span>
          <button className="about-ok" onClick={close}>
            好的
          </button>
        </footer>
      </div>
    </div>
  );
}
