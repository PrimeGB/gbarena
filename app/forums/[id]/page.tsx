"use client";

import Link from "next/link";
import Image from "next/image";
import { useCallback, useEffect, useState } from "react";
import { useParams } from "next/navigation";
import { supabase } from "../../../lib/supabase";
import styles from "./thread.module.css";

type ForumPost = {
  id: number;
  user_id: string | null;
  author: string | null;
  category: string | null;
  system: string | null;
  game: string | null;
  ladder: string | null;
  type: string | null;
  subject: string;
  message: string | null;
  replies: number | null;
  views: number | null;
  created_at: string;
  pinned: boolean;
  locked: boolean;
  hidden: boolean;
};

type ForumReply = {
  id: number;
  user_id: string | null;
  author: string | null;
  message: string;
  hidden: boolean;
  created_at: string;
};

function formatTimestamp(value: string | null | undefined) {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(date);
}

export default function ForumThreadPage() {
  const params = useParams<{ id: string }>();
  const id = params?.id;
  const [post, setPost] = useState<ForumPost | null>(null);
  const [replies, setReplies] = useState<ForumReply[]>([]);
  const [replyText, setReplyText] = useState("");
  const [userId, setUserId] = useState<string | null>(null);
  const [isStaff, setIsStaff] = useState(false);
  const [canManageThreads, setCanManageThreads] = useState(false);
  const [canPostAsGbStaff, setCanPostAsGbStaff] = useState(false);
  const [postAsGbStaff, setPostAsGbStaff] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [message, setMessage] = useState("");
  const [loadError, setLoadError] = useState("");

  const load = useCallback(async () => {
    if (!id) {
      setLoaded(true);
      return;
    }

    setLoaded(false);
    setLoadError("");
    const { data: sessionData } = await supabase.auth.getSession();
    const uid = sessionData.session?.user.id ?? null;
    setUserId(uid);

    if (uid) {
      const [moderation, administration] = await Promise.all([
        supabase.rpc("has_staff_permission", { permission_key: "basic_moderation" }),
        supabase.rpc("has_staff_permission", { permission_key: "staff_access" }),
      ]);
      if (moderation.error || administration.error) {
        setMessage(`Staff permissions could not be checked: ${moderation.error?.message || administration.error?.message}`);
      }
      setIsStaff(moderation.data === true);
      setCanManageThreads(administration.data === true);
      setCanPostAsGbStaff(administration.data === true);
    } else {
      setIsStaff(false);
      setCanManageThreads(false);
      setCanPostAsGbStaff(false);
      setPostAsGbStaff(false);
    }

    const { data: loadedPost, error: postError } = await supabase
      .from("forum_posts")
      .select("*")
      .eq("id", id)
      .maybeSingle();

    if (postError) {
      setPost(null);
      setReplies([]);
      setLoadError("This thread could not be loaded. Please try again.");
      setLoaded(true);
      return;
    }

    if (!loadedPost) {
      setPost(null);
      setReplies([]);
      setLoaded(true);
      return;
    }

    setPost(loadedPost);
    const { data: loadedReplies, error: repliesError } = await supabase
      .from("forum_replies")
      .select("*")
      .eq("post_id", id)
      .order("created_at", { ascending: true });

    if (repliesError) {
      setReplies([]);
      setLoadError("The thread loaded, but its replies could not be retrieved.");
    } else {
      setReplies(loadedReplies || []);
    }
    setLoaded(true);
  }, [id]);

  useEffect(() => {
    void Promise.resolve().then(load);
    if (id) supabase.rpc("gb_forum_view", { p_post: Number(id) }).then(() => undefined);
  }, [id, load]);

  async function submitReply(e: React.FormEvent) {
    e.preventDefault();
    setMessage("");
    if (!replyText.trim() || !id) return;

    if (postAsGbStaff) {
      const { data, error: sessionError } = await supabase.auth.getSession();
      if (sessionError || !data.session) {
        setMessage("Sign in again before posting as GB-Staff.");
        return;
      }

      try {
        const response = await fetch("/api/staff/forum/gb-ai", {
          method: "POST",
          headers: {
            Authorization: `Bearer ${data.session.access_token}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ action: "create_reply", postId: Number(id), message: replyText.trim() }),
          cache: "no-store",
        });
        const result: unknown = await response.json();
        const inserted = typeof result === "object" && result !== null && "posted" in result && result.posted === true;
        const attributed = typeof result === "object" && result !== null && "posted" in result &&
          result.posted === true && "author" in result && result.author === "GB-Staff";
        if (!response.ok || !attributed) {
          const errorMessage = typeof result === "object" && result !== null && "error" in result &&
            typeof result.error === "string" ? result.error : "The GB-Staff reply was not confirmed.";
          if (inserted) {
            setReplyText("");
            setPostAsGbStaff(false);
            void load();
          }
          setMessage(errorMessage);
          return;
        }
        setReplyText("");
        setPostAsGbStaff(false);
        setMessage("Reply posted as GB-Staff.");
        void load();
      } catch {
        setMessage("The GB-Staff reply request failed. Please retry.");
      }
      return;
    }

    const { error } = await supabase
      .from("forum_replies")
      .insert([{ post_id: Number(id), message: replyText.trim() }]);
    if (error) {
      setMessage(error.message);
      return;
    }
    setReplyText("");
    void load();
  }

  async function report(targetType: "post" | "reply", targetId: number) {
    const reason = window.prompt("Why are you reporting this? (spam, harassment, rule break...)");
    if (!reason || !reason.trim()) return;
    const { error } = await supabase
      .from("forum_reports")
      .insert([{ target_type: targetType, target_id: targetId, reason: reason.trim().slice(0, 500) }]);
    setMessage(error ? "Could not send the report." : "Thanks. Staff will review your report.");
  }

  async function updatePost(fields: { pinned?: boolean; locked?: boolean; hidden?: boolean }) {
    if (!id) return;
    const { error } = await supabase.from("forum_posts").update(fields).eq("id", id);
    if (error) setMessage(error.message);
    else void load();
  }

  async function hideReply(replyId: number, hidden: boolean) {
    const { error } = await supabase.from("forum_replies").update({ hidden }).eq("id", replyId);
    if (error) setMessage(error.message);
    else void load();
  }

  async function labelReplyAsGbStaff(replyId: number) {
    const { data, error: sessionError } = await supabase.auth.getSession();
    if (sessionError || !data.session) {
      setMessage("Sign in again before changing reply attribution.");
      return;
    }

    try {
      const response = await fetch("/api/staff/forum/gb-ai", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${data.session.access_token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ action: "label_reply", replyId }),
        cache: "no-store",
      });
      const result: unknown = await response.json();
      if (!response.ok) {
        const errorMessage = typeof result === "object" && result !== null && "error" in result &&
          typeof result.error === "string" ? result.error : "Reply attribution could not be updated.";
        setMessage(errorMessage);
        return;
      }
      setMessage("Reply attribution updated to GB-Staff.");
      void load();
    } catch {
      setMessage("The attribution request failed. Please retry.");
    }
  }

  async function deleteReply(replyId: number) {
    if (!window.confirm("Delete this reply?")) return;
    const { error } = await supabase.from("forum_replies").delete().eq("id", replyId);
    if (error) setMessage(error.message);
    else void load();
  }

  async function deleteThread() {
    if (!id || !window.confirm("Delete this entire thread and its replies?")) return;
    const { data, error } = await supabase.from("forum_posts").delete().eq("id", id).select("id");
    if (error) setMessage(error.message);
    else if (!data?.length) setMessage("The thread was not deleted. Check your permissions and try again.");
    else window.location.assign("/forums");
  }

  if (!post) {
    return (
      <main className={styles.page}>
        <div className={styles.shell}>
          <Link className={styles.backLink} href="/forums">
            <span aria-hidden="true">‹</span> Forums
          </Link>
          <section className={styles.emptyState} aria-live="polite">
            <span className={styles.eyebrow}>Community</span>
            <h1>{loaded ? "Thread not found" : "Loading thread"}</h1>
            <p>
              {loadError ||
                (loaded ? "The requested forum thread could not be located." : "Getting the conversation ready…")}
            </p>
            {loaded && <Link className={styles.secondaryButton} href="/forums">Back to forums</Link>}
          </section>
        </div>
      </main>
    );
  }

  const metadata = [
    { label: "Board", value: post.category },
    { label: "Platform", value: post.system },
    { label: "Game", value: post.game },
    { label: "Ladder", value: post.ladder },
    { label: "Post type", value: post.type },
  ].filter((item): item is { label: string; value: string } => Boolean(item.value?.trim()));

  const createdAt = formatTimestamp(post.created_at);

  return (
    <main className={styles.page}>
      <div className={styles.shell}>
        <Link className={styles.backLink} href="/forums">
          <span aria-hidden="true">‹</span> Forums
        </Link>

        <header className={styles.threadHero}>
          <div className={styles.heroTopline}>
            <span className={styles.eyebrow}>Community thread</span>
            <div className={styles.statusList} aria-label="Thread status">
              {post.pinned && <span className={`${styles.statusBadge} ${styles.pinned}`}>Pinned</span>}
              {post.locked && <span className={`${styles.statusBadge} ${styles.locked}`}>Locked</span>}
              {post.hidden && <span className={`${styles.statusBadge} ${styles.hidden}`}>Hidden</span>}
            </div>
          </div>
          <h1 className={styles.title}>{post.subject}</h1>
          <div className={styles.authorLine}>
            <span className={styles.authorMark} aria-hidden="true">
              {post.author === "GB-Staff" ? (
                <Image
                  className={styles.staffAvatarImage}
                  src="/mascot-gamebattles-hd.webp"
                  width={34}
                  height={34}
                  alt=""
                />
              ) : (
                (post.author || "P").slice(0, 1).toUpperCase()
              )}
            </span>
            <span>
              Posted by <strong>{post.author || "Player"}</strong>
              {createdAt && <time dateTime={post.created_at}> · {createdAt}</time>}
            </span>
          </div>
          <div className={styles.heroFooter}>
            <div className={styles.metadata}>
              {metadata.map((item) => (
                <span className={styles.metaChip} key={item.label}>
                  <span>{item.label}</span>
                  <strong>{item.value}</strong>
                </span>
              ))}
            </div>
            <div className={styles.stats} aria-label="Thread activity">
              <span><strong>{post.replies ?? replies.length}</strong> replies</span>
              <span><strong>{post.views ?? 0}</strong> views</span>
            </div>
          </div>
        </header>

        <article className={styles.postCard}>
          <div className={styles.postBody}>{post.message || <span className={styles.muted}>(no message)</span>}</div>
          <div className={styles.postActions}>
            <div className={styles.actionGroup}>
              {userId && post.user_id !== userId && (
                <button className={styles.actionButton} type="button" onClick={() => report("post", post.id)}>
                  Report thread
                </button>
              )}
              {isStaff && (
                <>
                  {canManageThreads && (
                    <button className={styles.actionButton} type="button" onClick={() => updatePost({ pinned: !post.pinned })}>
                      {post.pinned ? "Unpin" : "Pin"}
                    </button>
                  )}
                  {canManageThreads && (
                    <button className={styles.actionButton} type="button" onClick={() => updatePost({ locked: !post.locked })}>
                      {post.locked ? "Unlock" : "Lock"}
                    </button>
                  )}
                  <button className={styles.actionButton} type="button" onClick={() => updatePost({ hidden: !post.hidden })}>
                    {post.hidden ? "Unhide" : "Hide"}
                  </button>
                </>
              )}
              {userId && (canManageThreads || post.user_id === userId) && (
                <button className={`${styles.actionButton} ${styles.dangerAction}`} type="button" onClick={deleteThread}>
                  Delete thread
                </button>
              )}
            </div>
          </div>
        </article>

        {(message || loadError) && (
          <div className={styles.notice} role={loadError ? "alert" : "status"}>
            {message || loadError}
          </div>
        )}

        <section className={styles.repliesSection} aria-labelledby="replies-heading">
          <div className={styles.sectionHeading}>
            <div>
              <span className={styles.eyebrow}>The conversation</span>
              <h2 id="replies-heading">Replies <span>{replies.length}</span></h2>
            </div>
          </div>

          {replies.length === 0 ? (
            <div className={styles.noReplies}>
              <span className={styles.noRepliesIcon} aria-hidden="true">↳</span>
              <div>
                <strong>Start the conversation</strong>
                <p>There are no replies yet. Share a helpful response with the community.</p>
              </div>
            </div>
          ) : (
            <div className={styles.replyList}>
              {replies.map((reply) => {
                const replyCreatedAt = formatTimestamp(reply.created_at);
                return (
                  <article className={`${styles.replyCard} ${reply.hidden ? styles.replyHidden : ""}`} key={reply.id}>
                    <div className={styles.replyHeader}>
                      <div className={styles.replyAuthor}>
                        <span className={styles.replyAvatar} aria-hidden="true">
                          {reply.author === "GB-Staff" ? (
                            <Image
                              className={styles.staffAvatarImage}
                              src="/mascot-gamebattles-hd.webp"
                              width={31}
                              height={31}
                              alt=""
                            />
                          ) : (
                            (reply.author || "P").slice(0, 1).toUpperCase()
                          )}
                        </span>
                        <div>
                          <strong>{reply.author || "Player"}</strong>
                          {replyCreatedAt && <time dateTime={reply.created_at}>{replyCreatedAt}</time>}
                        </div>
                      </div>
                      <div className={styles.replyActions}>
                        {reply.hidden && <span className={`${styles.statusBadge} ${styles.hidden}`}>Hidden</span>}
                        {userId && reply.user_id !== userId && (
                          <button className={styles.actionButton} type="button" onClick={() => report("reply", reply.id)}>
                            Report
                          </button>
                        )}
                        {(isStaff || reply.user_id === userId) && (
                          <button className={`${styles.actionButton} ${styles.dangerAction}`} type="button" onClick={() => deleteReply(reply.id)}>
                            Delete
                          </button>
                        )}
                        {isStaff && (
                          <button className={styles.actionButton} type="button" onClick={() => hideReply(reply.id, !reply.hidden)}>
                            {reply.hidden ? "Unhide" : "Hide"}
                          </button>
                        )}
                        {canManageThreads && reply.user_id === userId && reply.author !== "GB-Staff" && (
                          <button
                            className={styles.actionButton}
                            type="button"
                            onClick={() => labelReplyAsGbStaff(reply.id)}
                          >
                            Use GB-Staff attribution
                          </button>
                        )}
                      </div>
                    </div>
                    <div className={styles.replyBody}>{reply.message}</div>
                  </article>
                );
              })}
            </div>
          )}

          {!userId ? (
            <div className={styles.replyPrompt}>
              <p>Join the conversation and share your thoughts.</p>
              <Link className={styles.primaryButton} href="/login">Log in to reply</Link>
            </div>
          ) : post.locked ? (
            <div className={styles.lockedNotice}>
              <span aria-hidden="true">🔒</span> This thread is locked. New replies are turned off.
            </div>
          ) : (
            <form className={styles.replyForm} onSubmit={submitReply}>
              <label htmlFor="reply-message">Write a reply</label>
              <textarea
                id="reply-message"
                value={replyText}
                onChange={(e) => setReplyText(e.target.value)}
                placeholder="Add something helpful to the conversation…"
                required
              />
              {canPostAsGbStaff && (
                <label className={styles.gbStaffAttribution}>
                  <input
                    type="checkbox"
                    checked={postAsGbStaff}
                    onChange={(event) => setPostAsGbStaff(event.target.checked)}
                  />
                  Post this AI-written update as GB-Staff
                </label>
              )}
              <div className={styles.formFooter}>
                <span>Keep it respectful and on topic.</span>
                <button className={styles.primaryButton} type="submit" disabled={!replyText.trim()}>
                  {postAsGbStaff ? "Post as GB-Staff" : "Post reply"}
                </button>
              </div>
            </form>
          )}
        </section>
      </div>
    </main>
  );
}
