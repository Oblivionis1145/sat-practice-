// Supabase Edge Function：管理员管理试点学生账号（新建、停用、恢复、重置密码）。
// 只有管理员能调用（用数据库里的 is_admin() 判断）。网站不开放注册，学生账号只能从这里建。
//
// 学生用代号（P01–P99）登录。Supabase Auth 需要邮箱，所以每个代号对应一个不会收信的内部邮箱：
//   p01@<PILOT_EMAIL_DOMAIN>
// PILOT_EMAIL_DOMAIN 必须和网站 supabase-config.js 里的 pilotEmailDomain 一样。
// 建号时直接设成「已确认」，不会发任何邮件。
//
// 需要的 Secrets：不需要另外设置。SUPABASE_URL 和服务端密钥由 Supabase 自动提供。
// 可选：PILOT_EMAIL_DOMAIN（默认见下面）。
import { withSupabase } from "npm:@supabase/server@1";

const DOMAIN = (Deno.env.get("PILOT_EMAIL_DOMAIN") || "pilot.oblivionis1145.github.io").toLowerCase();
const BANNED = "876000h"; // 约 100 年，相当于停用

const fail = (code: string, status = 400, message = code) => Response.json({ error: code, message }, { status });
const emailOf = (pilotId: string) => `${pilotId.toLowerCase()}@${DOMAIN}`;
const okId = (s: unknown): s is string => typeof s === "string" && /^P[0-9]{2,3}$/.test(s);
const okPass = (s: unknown): s is string => typeof s === "string" && s.length >= 8 && s.length <= 72;

export default {
  fetch: withSupabase({ auth: "user" }, async (req, ctx) => {
    if (req.method !== "POST") return fail("method_not_allowed", 405);
    const { data: isAdmin, error: adminErr } = await ctx.supabase.rpc("is_admin");
    if (adminErr || isAdmin !== true) return fail("not_admin", 403);

    let body: { action?: string; pilot_id?: unknown; password?: unknown; note?: unknown };
    try { body = await req.json(); } catch { return fail("bad_request", 400, "invalid JSON"); }
    const admin = ctx.supabaseAdmin;
    const pilotId = typeof body.pilot_id === "string" ? body.pilot_id.trim().toUpperCase() : body.pilot_id;
    if (!okId(pilotId)) return fail("bad_pilot_id", 400, "pilot ID must look like P01");

    const findRow = async () => {
      const { data, error } = await admin.from("pilot_students").select("user_id,pilot_id,active").eq("pilot_id", pilotId).maybeSingle();
      if (error) throw new Error(error.message);
      return data as { user_id: string; pilot_id: string; active: boolean } | null;
    };

    try {
      switch (body.action) {
        case "create": {
          if (!okPass(body.password)) return fail("bad_password", 400, "password must be 8–72 characters");
          if (await findRow()) return fail("exists", 409, `${pilotId} already exists`);
          const { data, error } = await admin.auth.admin.createUser({
            email: emailOf(pilotId),
            password: body.password,
            email_confirm: true,
            user_metadata: { pilot_id: pilotId },
          });
          if (error || !data.user) return fail("auth_error", 400, error?.message || "could not create user");
          const note = typeof body.note === "string" ? body.note.slice(0, 200) : "";
          const { error: insErr } = await admin.from("pilot_students").insert({ user_id: data.user.id, pilot_id: pilotId, note });
          if (insErr) {
            await admin.auth.admin.deleteUser(data.user.id); // 不留下没有代号的账号
            return fail("db_error", 500, insErr.message);
          }
          return Response.json({ ok: true, pilot_id: pilotId, email: emailOf(pilotId) });
        }
        case "deactivate":
        case "reactivate": {
          const row = await findRow();
          if (!row) return fail("not_found", 404, `${pilotId} not found`);
          const active = body.action === "reactivate";
          // 停用：禁止登录和续期（已经打开的页面最多再保持 1 小时登录状态，但数据库会立刻拒绝它上传）
          const { error } = await admin.auth.admin.updateUserById(row.user_id, { ban_duration: active ? "none" : BANNED });
          if (error) return fail("auth_error", 400, error.message);
          const { error: upErr } = await admin.from("pilot_students").update({ active }).eq("user_id", row.user_id);
          if (upErr) return fail("db_error", 500, upErr.message);
          return Response.json({ ok: true, pilot_id: pilotId, active });
        }
        case "reset_password": {
          if (!okPass(body.password)) return fail("bad_password", 400, "password must be 8–72 characters");
          const row = await findRow();
          if (!row) return fail("not_found", 404, `${pilotId} not found`);
          const { error } = await admin.auth.admin.updateUserById(row.user_id, { password: body.password });
          if (error) return fail("auth_error", 400, error.message);
          return Response.json({ ok: true, pilot_id: pilotId });
        }
        default:
          return fail("bad_action", 400, "action must be create, deactivate, reactivate or reset_password");
      }
    } catch (err) {
      return fail("server_error", 500, String(err));
    }
  }),
};
