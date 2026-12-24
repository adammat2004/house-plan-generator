"use client";

import { useEffect, useRef, useState } from "react";
import type { AgentPhoto } from "@/domain/agent/request";
import { Button } from "@/components/ui/controls";
import { ImageIcon } from "@/components/ui/icons";
import { preparePhoto } from "@/home/photo";
import { assistant, editorStores, useAssistantState } from "../../state/editor";
import { ROOM_PHOTO_REQUEST } from "../../state/startMessage";
import { askWithPhoto } from "./askWithPhoto";

/** Picks a photo from the device and hands it over ready to send; what's wrong with it goes to `onError`. */
export function PhotoInput({ inputRef, testId, onPhoto, onError }: { inputRef: React.RefObject<HTMLInputElement | null>; testId: string; onPhoto: (photo: AgentPhoto) => void; onError: (message: string | null) => void }) {
  return (
    <input
      ref={inputRef}
      type="file"
      accept="image/jpeg,image/png,image/webp"
      hidden
      data-testid={testId}
      onChange={(e) => {
        const file = e.target.files?.[0];
        e.target.value = "";
        if (!file) return;
        onError(null);
        preparePhoto(file).then(
          ({ photo }) => onPhoto(photo),
          (error: Error) => onError(error.message),
        );
      }}
    />
  );
}

/**
 * "Build from a photo": the picked photo of a kitchen or living room goes to
 * the chat, which builds it in this room (or, from the list of rooms, in the
 * one with the same use) as one change to keep or undo.
 */
export function RoomPhotoButton({ roomName }: { roomName?: string }) {
  const available = useAssistantState((s) => s.available);
  const running = useAssistantState((s) => s.running);
  const file = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (assistant.store.getState().available === "unknown") void assistant.checkAvailable();
  }, []);
  const off = available === "no";
  return (
    <div className="room-photo">
      <Button className="btn-block" disabled={off || running} onClick={() => file.current?.click()} data-testid="room-photo">
        <ImageIcon width={16} height={16} /> {running ? "The assistant is working…" : "Build from a photo"}
      </Button>
      <PhotoInput
        inputRef={file}
        testId="room-photo-input"
        onError={setError}
        onPhoto={(photo) => {
          editorStores.session.setState({ chatFolded: false });
          void askWithPhoto(roomName ? `Build the room in this photo in the ${roomName}.` : ROOM_PHOTO_REQUEST, photo);
        }}
      />
      {error ? (
        <p className="field-hint is-error" role="alert">
          {error}
        </p>
      ) : (
        <p className="field-hint">
          {off ? "Needs the AI assistant, which isn't set up here." : roomName ? "Add a photo of a room you like: its layout, furniture, colours and floor are built here, replacing this room's furniture." : "Add a photo of a kitchen, living room or any other room, and it's built in yours."}
        </p>
      )}
    </div>
  );
}
