"use client";

import { useState } from "react";
import { Empty, PaginationControls } from "./record-ui";
import { usePagination } from "../hooks/use-pagination";
import { dateTimeText } from "../lib/format.mjs";

export default function VideoDescriptions({
  items,
  saving,
  canManage,
  author,
  upsert,
  createId,
  copyText,
}) {
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const [copyNotice, setCopyNotice] = useState("");
  const visibleItems = items.filter((item) => item.archived !== true);
  const pagination = usePagination(visibleItems);

  const saveVideo = async (event) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const title = String(data.get("title") || "").trim();
    const caption = String(data.get("caption") || "").trim();
    if (!title || !caption) return;
    const hashtags = String(data.get("hashtags") || "")
      .split(/[\s,]+/)
      .map((tag) => tag.trim())
      .filter(Boolean)
      .map((tag) => tag.startsWith("#") ? tag : `#${tag}`)
      .join(" ");
    const video = {
      ...editing,
      id: editing?.id || createId(),
      title,
      caption,
      hashtags,
      updatedAt: new Date().toISOString(),
      author,
    };
    const saved = await upsert(video, editing);
    if (!saved) return;
    setOpen(false);
    setEditing(null);
  };

  const copyVideo = async (video) => {
    try {
      await copyText([video.caption, video.hashtags].filter(Boolean).join("\n\n"));
      setCopyNotice("Скопировано");
    } catch (error) {
      setCopyNotice(error.message || "Не удалось скопировать");
    }
    window.setTimeout(() => setCopyNotice(""), 1800);
  };

  const hideVideo = async (video) => {
    const saved = await upsert({ ...video, archived: true }, video);
    if (saved) setEditing(null);
  };

  return (
    <>
      <section className="section-head video-category-head">
        <div>
          <p className="eyebrow">Тексты и хештеги</p>
          <h2>Описания для видео</h2>
        </div>
        <span className="video-library-count">{visibleItems.length}</span>
        {canManage && (
          <button type="button" className="text-button" disabled={saving} onClick={() => {
            setEditing(null);
            setOpen(true);
          }}>+ Описание</button>
        )}
      </section>
      <section className="video-description-list">
        {pagination.items.map((video) => (
          <article className="video-description-card" key={video.id}>
            <div className="video-description-copy">
              <strong>{video.title || "Описание"}</strong>
              <p>{video.caption || ""}</p>
              {video.hashtags && <small>{video.hashtags}</small>}
              <small className="video-description-date">
                {video.updatedAt ? dateTimeText(video.updatedAt) : "Сохранённое описание"}
              </small>
            </div>
            <div className="video-description-actions">
              <button type="button" className="secondary-button" onClick={() => copyVideo(video)}>
                {copyNotice || "Копировать"}
              </button>
              {canManage && (
                <>
                  <button type="button" onClick={() => { setEditing(video); setOpen(true); }}>Изменить</button>
                  <button type="button" className="order-delete" disabled={saving} onClick={() => hideVideo(video)}>Скрыть</button>
                </>
              )}
            </div>
          </article>
        ))}
        {!visibleItems.length && (
          <Empty
            title="Описаний пока нет"
            text={canManage ? "Добавьте текст и хештеги для публикаций студии." : "Сохранённые описания появятся здесь."}
          />
        )}
      </section>
      <PaginationControls pagination={pagination} />
      {open && (
        <div className="modal-backdrop" role="presentation" onMouseDown={(event) => event.target === event.currentTarget && !saving && setOpen(false)}>
          <form className="sheet" onSubmit={saveVideo}>
            <div className="sheet-head">
              <h2>{editing ? "Редактировать описание" : "Новое описание"}</h2>
              <button type="button" disabled={saving} onClick={() => setOpen(false)}>Закрыть</button>
            </div>
            <label>Название<input name="title" required defaultValue={editing?.title || ""} placeholder="Результат полировки" /></label>
            <label>Описание<textarea name="caption" rows="5" required defaultValue={editing?.caption || ""} placeholder="Текст для публикации..." /></label>
            <label>Хештеги<input name="hashtags" defaultValue={editing?.hashtags || ""} placeholder="#angeldetailing #detailing" /></label>
            <button className="primary-button sticky-save" type="submit" disabled={saving}>
              {saving ? "Сохранение..." : editing ? "Сохранить изменения" : "Сохранить описание"}
            </button>
          </form>
        </div>
      )}
    </>
  );
}
