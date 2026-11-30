"use client";
import { Camera, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { cameraPhoto, stopReportCamera } from "@/lib/report-camera";

export function ReportCamera({ onPhoto, onClose, onNativeCamera }: { onPhoto: (file: File) => void; onClose: () => void; onNativeCamera: () => void }) {
  const video = useRef<HTMLVideoElement>(null), stream = useRef<MediaStream | null>(null), live = useRef(true);
  const [ready, setReady] = useState(false), [capturing, setCapturing] = useState(false), [error, setError] = useState("");
  useEffect(() => {
    let disposed = false; live.current = true;
    const start = async () => {
      try {
        if (!navigator.mediaDevices?.getUserMedia) throw new Error("UNAVAILABLE");
        const value = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: "environment" }, width: { ideal: 1280 }, height: { ideal: 960 } }, audio: false });
        if (disposed) { stopReportCamera(value); return; }
        stream.current = value;
        if (video.current) { video.current.srcObject = value; await video.current.play(); }
      } catch (cause) {
        stopReportCamera(stream.current); stream.current = null;
        if (!disposed) setError(cause instanceof DOMException && cause.name === "NotAllowedError" ? "카메라 권한을 허용하거나 휴대폰 기본 카메라로 촬영해 주세요." : "이 브라우저에서 카메라를 열지 못했어요. 기본 카메라로 촬영할 수 있어요.");
      }
    };
    void start();
    return () => { disposed = true; live.current = false; stopReportCamera(stream.current); stream.current = null; };
  }, []);
  const take = async () => {
    if (!video.current || !ready || capturing) return;
    setCapturing(true);
    try { const file = await cameraPhoto(video.current); stopReportCamera(stream.current); stream.current = null; if (live.current) onPhoto(file); }
    catch (cause) { if (live.current) { setError(cause instanceof Error ? cause.message : "촬영하지 못했습니다."); setCapturing(false); } }
  };
  return <section className="uwat-camera" aria-label="현장 사진 촬영">
    <div className="uwat-camera-head"><strong>현장 사진 찍기</strong><button type="button" onClick={onClose} disabled={capturing} aria-label="카메라 닫기"><X size={20}/></button></div>
    <video ref={video} autoPlay playsInline muted onLoadedData={() => setReady(true)} aria-label="촬영할 현장 미리보기"/>
    {error ? <p role="alert">{error}</p> : <p role="status">{ready ? "안전한 곳에서 현장이 잘 보이게 찍어 주세요." : "카메라 권한과 연결을 확인하고 있어요."}</p>}
    <button className="uwat-shutter" type="button" disabled={!ready || capturing || Boolean(error)} onClick={() => void take()}><Camera size={21}/>{capturing ? "사진 준비 중" : "촬영해서 제보"}</button>
    <button type="button" className="uwat-native-camera" disabled={capturing} onClick={() => { onClose(); onNativeCamera(); }}>휴대폰 기본 카메라로 촬영</button>
  </section>;
}
