import { applyDistribution, nativeUpdateTarget } from "../updates/distribution";
import type { UpdatePolicy } from "../updates/types";

const PLAY = "https://play.google.com/store/apps/details?id=com.panditjiexpress.customer";
const WEB = "https://panditji-express2.vercel.app/download/customer";

function policy(over: Partial<UpdatePolicy> = {}): UpdatePolicy {
  return {
    maintenance: false,
    update_required: false,
    update_available: false,
    is_mandatory: false,
    download_url: "https://example.com/app.apk",
    store_url: null,
    latest_version: "1.0.1",
    ...(over as object),
  } as UpdatePolicy;
}

describe("distribution-aware native updates", () => {
  it("suppresses OPTIONAL native prompts on Play (Play auto-updates)", () => {
    expect(applyDistribution("optional", "play")).toBe("ok");
  });

  it("keeps optional prompts for website installs", () => {
    expect(applyDistribution("optional", "website")).toBe("optional");
  });

  it("never suppresses mandatory or maintenance", () => {
    expect(applyDistribution("mandatory", "play")).toBe("mandatory");
    expect(applyDistribution("maintenance", "play")).toBe("maintenance");
  });

  it("sends Play installs to the Play listing, never the website APK", () => {
    const target = nativeUpdateTarget(policy({ update_available: true }), {
      distribution: "play",
      playUrl: PLAY,
      downloadUrl: WEB,
    });
    expect(target).toBe(PLAY);
    expect(target).not.toContain("download");
  });

  it("sends website installs to the policy/website APK target", () => {
    const target = nativeUpdateTarget(policy({ update_available: true }), {
      distribution: "website",
      playUrl: PLAY,
      downloadUrl: WEB,
    });
    expect(target).toBe("https://example.com/app.apk");
  });
});
