// Tests for the pure banner-state logic.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { bannerKindOf } from "../banner-state.ts";

describe("bannerKindOf", () => {
	it("shows nothing while connected", () => {
		assert.equal(bannerKindOf("connected", true), undefined);
		assert.equal(bannerKindOf("connected", false), undefined);
		assert.equal(bannerKindOf("connected", true, true), undefined);
	});

	it("reports offline when the browser is offline", () => {
		assert.equal(bannerKindOf("waiting", false), "offline");
		assert.equal(bannerKindOf("connecting", false), "offline");
		assert.equal(bannerKindOf(undefined, false), "offline");
	});

	it("reports waiting/connecting while online, preferring auth-expired when detected", () => {
		assert.equal(bannerKindOf("waiting", true), "waiting");
		assert.equal(bannerKindOf("connecting", true), "connecting");
		assert.equal(bannerKindOf(undefined, true), "connecting");
		assert.equal(bannerKindOf("waiting", true, true), "auth-expired");
		assert.equal(bannerKindOf("connecting", true, true), "auth-expired");
	});
});
