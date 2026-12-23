import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import { PopupWindow } from "./components/PopupWindow";
import "./index.css";

const params = new URLSearchParams(window.location.search);
const popupId = params.get("popup");

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    {popupId ? <PopupWindow downloadId={popupId} /> : <App />}
  </React.StrictMode>
);
