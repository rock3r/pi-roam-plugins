// Composer controls for side chats:
// - In the main conversation: a "New side chat" button (and command) that forks main at the latest entry and opens it.
// - In a side chat: a "Send last answer to main" button that posts the side chat's newest answer back to main.

import { IconButton, Tooltip } from "@earendil-works/elanor-react";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import {
	CallSplitIcon,
	CheckIcon,
	type Command,
	SubdirectoryArrowRightIcon,
	useAction,
	useCommand,
	useHeld,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import { SubagentPane } from "@earendil-works/pi-roam/v1/web/subagents";
import {
	type ComposerButtonProps,
	useOpenConversation,
	useSessionSide,
} from "@earendil-works/pi-roam/v1/web/transcript";
import { useCallback, useEffect, useRef, useState } from "react";
import { SideChats } from "./contract.ts";
import { messages } from "./messages.ts";
import { sideChatsPlugin } from "./plugin.ts";

const STATE_READ = ["main", "chats"] as const;

/** Command palette command to start a new side chat from the current conversation. */
export const NewSideChatCommand: Command = {
	id: sideChatsPlugin.id("new"),
	title: messages.message("newSideChat"),
	icon: CallSplitIcon,
};

/** Composer controls for starting a side chat (main) or sending a side chat's answer back to main. */
export function SideChatControls({ where }: ComposerButtonProps) {
	const { t } = useMessages(messages);
	const session = where.session;
	const conversation = where.conversation;
	const hold = useHeld(SideChats, session === undefined ? undefined : { session }, STATE_READ);
	const held = hold.kind === "ready" ? hold.held : undefined;
	const action = useAction(held);
	const side = useSessionSide();
	const openConversation = useOpenConversation();
	const canSend = held?.can.send;
	const main = held?.data.main ?? null;
	const chats = held?.data.chats ?? [];
	const sideChat = conversation === undefined ? undefined : chats.find((item) => item.conversation === conversation);
	const [sentToMain, setSentToMain] = useState(false);
	const sentTimer = useRef<number | undefined>(undefined);

	useEffect(
		() => () => {
			if (sentTimer.current !== undefined) window.clearTimeout(sentTimer.current);
		},
		[],
	);

	const openSide = useCallback(
		(key: ConversationKey) => {
			if (side !== undefined) side.open(SubagentPane, key);
			else openConversation?.(key);
		},
		[side, openConversation],
	);

	const forkNew = useCallback(async () => {
		if (canSend === undefined || conversation === undefined) return;
		const result = await action.run((ctx) => canSend.create({ from: conversation }, ctx));
		if (result.kind === "done") openSide(result.value.conversation);
	}, [action, canSend, conversation, openSide]);

	const canStartSideChat =
		canSend !== undefined &&
		conversation !== undefined &&
		sideChat === undefined &&
		(main === null || conversation === main);

	useCommand(NewSideChatCommand, canStartSideChat ? forkNew : undefined);

	const sendForMain = useCallback(async () => {
		if (canSend === undefined || conversation === undefined) return;
		const result = await action.run((ctx) => canSend.sendToMain({ from: conversation }, ctx));
		if (result.kind === "done") {
			setSentToMain(true);
			if (sentTimer.current !== undefined) window.clearTimeout(sentTimer.current);
			sentTimer.current = window.setTimeout(() => setSentToMain(false), 2000);
		}
	}, [action, canSend, conversation]);

	if (session === undefined || conversation === undefined || canSend === undefined) return null;

	if (sideChat !== undefined) {
		const label = action.error ?? t(sentToMain ? "sentToMain" : "sendToMain");
		return (
			<Tooltip.Root>
				<Tooltip.Trigger
					render={
						<IconButton
							aria-label={t("sendToMain")}
							data-side-chat-send-to-main=""
							density="default"
							disabled={action.pending}
							hierarchy="tertiary"
							onClick={() => void sendForMain()}
						/>
					}
				>
					{sentToMain ? <CheckIcon /> : <SubdirectoryArrowRightIcon />}
				</Tooltip.Trigger>
				<Tooltip.Portal>
					<Tooltip.Positioner side="top">
						<Tooltip.Popup>{label}</Tooltip.Popup>
					</Tooltip.Positioner>
				</Tooltip.Portal>
			</Tooltip.Root>
		);
	}

	if (!canStartSideChat) return null;
	const newLabel = action.error ?? t("newSideChat");
	return (
		<Tooltip.Root>
			<Tooltip.Trigger
				render={
					<IconButton
						aria-label={t("newSideChat")}
						data-side-chat-new=""
						density="default"
						disabled={action.pending}
						hierarchy="tertiary"
						onClick={() => void forkNew()}
					/>
				}
			>
				<CallSplitIcon />
			</Tooltip.Trigger>
			<Tooltip.Portal>
				<Tooltip.Positioner side="top">
					<Tooltip.Popup>{newLabel}</Tooltip.Popup>
				</Tooltip.Positioner>
			</Tooltip.Portal>
		</Tooltip.Root>
	);
}
