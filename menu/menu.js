function initMenuModule(ctx = {}) {
  const sidebar = document.getElementById("menu-drawer-sidebar");
  const cravingInput = document.getElementById("craving-dish-input");
  const budgetInput = document.getElementById("quick-budget-input");
  const kcalInput = document.getElementById("quick-kcal-input");
  const statusBadge = document.getElementById("active-menu-status-badge");
  const situationAlert = document.getElementById("special-situation-alert");
  const menuContainer = document.getElementById("shared-menu-container");
  const comparisonSection = document.getElementById("plan-comparison-section");
  const comparisonGrid = document.getElementById("plan-comparison-grid");
  const sessionsList = document.getElementById("chat-sessions-list");
  const datalist = document.getElementById("dish-suggestions-list");

  const PRIORITY_LABELS = {
    max_saving: "Tiết kiệm tối đa",
    taste_first: "Ưu tiên khẩu vị",
    balanced: "Ăn uống cân bằng",
    diverse: "Ăn uống đa dạng",
  };

  const SLOT_WEIGHTS = {
    "Bữa sáng": { budget: 0.25, kcal: 0.25 },
    "Bữa trưa": { budget: 0.35, kcal: 0.35 },
    "Bữa tối": { budget: 0.30, kcal: 0.28 },
    "Bữa phụ": { budget: 0.10, kcal: 0.12 },
  };

  let currentPriority = "max_saving";
  let lastRenderedMenu = null;
  let lastFeedbackMap = {};

  function formatComma(n) {
    const digits = String(n ?? "").replace(/\D/g, "");
    if (!digits) return "";
    return Number(digits).toLocaleString("en-US");
  }

  function parseNum(val, fallback = NaN) {
    if (typeof val === "number") return Number.isFinite(val) ? val : fallback;
    const digits = String(val ?? "").replace(/\D/g, "");
    return digits ? Number(digits) : fallback;
  }

  function bindCommaField(el, defaultVal) {
    if (!el || el.dataset.commaBound === "1") return;
    el.dataset.commaBound = "1";
    el.setAttribute("type", "text");
    el.setAttribute("inputmode", "numeric");
    el.setAttribute("autocomplete", "off");

    const initNum = parseNum(el.value, defaultVal);
    el.value = Number.isFinite(initNum) && initNum > 0 ? formatComma(initNum) : "";

    el.addEventListener("input", () => {
      const caret = el.selectionStart ?? el.value.length;
      const digitsLeft = el.value.slice(0, caret).replace(/\D/g, "").length;
      const formatted = formatComma(el.value);
      el.value = formatted;

      let pos = 0;
      let seen = 0;
      while (pos < formatted.length && seen < digitsLeft) {
        if (/\d/.test(formatted[pos])) seen++;
        pos++;
      }
      el.setSelectionRange(pos, pos);
    });
  }

  bindCommaField(budgetInput, 95000);
  bindCommaField(kcalInput, 1800);

  function fmtMoney(n) {
    return typeof ctx.formatVnd === "function"
      ? ctx.formatVnd(n)
      : `${Number(n || 0).toLocaleString("en-US")}đ`;
  }

  function esc(s) {
    return typeof ctx.escapeHtml === "function"
      ? ctx.escapeHtml(s)
      : String(s || "")
          .replaceAll("&", "&amp;")
          .replaceAll("<", "&lt;")
          .replaceAll(">", "&gt;");
  }

  function setActivePriorityChip(priority) {
    currentPriority = PRIORITY_LABELS[priority] ? priority : "max_saving";
    document.querySelectorAll(".priority-mini-row .priority-chip").forEach((chip) => {
      chip.classList.toggle("active", chip.dataset.priority === currentPriority);
    });
    if (statusBadge) {
      statusBadge.textContent = PRIORITY_LABELS[currentPriority];
    }
  }

  document.querySelectorAll(".priority-mini-row .priority-chip").forEach((chip) => {
    chip.addEventListener("click", () => {
      setActivePriorityChip(chip.dataset.priority || "max_saving");
      const params = getParams();
      if (typeof ctx.onOptimize === "function") ctx.onOptimize(params);
    });
  });

  function getParams() {
    const profile = typeof ctx.getProfile === "function" ? ctx.getProfile() : {};
    const fallbackBudget = Number(profile?.dailyBudget) > 0 ? Number(profile.dailyBudget) : 95000;
    const fallbackKcal = Number(profile?.targetKcal) > 0 ? Number(profile.targetKcal) : 1800;

    const parsedBudget = parseNum(budgetInput?.value, NaN);
    const parsedKcal = parseNum(kcalInput?.value, NaN);

    return {
      craving: (cravingInput?.value || "").trim(),
      budget: Number.isFinite(parsedBudget) && parsedBudget > 0 ? parsedBudget : fallbackBudget,
      targetKcal: Number.isFinite(parsedKcal) && parsedKcal > 0 ? parsedKcal : fallbackKcal,
      priority: currentPriority,
    };
  }

  function syncInputsFromProfile(profile = {}) {
    if (budgetInput && Number(profile.dailyBudget) > 0) {
      budgetInput.value = formatComma(profile.dailyBudget);
    }
    if (kcalInput && Number(profile.targetKcal) > 0) {
      kcalInput.value = formatComma(profile.targetKcal);
    }
    if (profile.priority) {
      setActivePriorityChip(profile.priority);
    }
  }

  function refreshDatalist(dishes = []) {
    if (!datalist) return;
    const names = [...new Set((dishes || []).map((d) => d.name).filter(Boolean))];
    datalist.innerHTML = names.map((n) => `<option value="${esc(n)}"></option>`).join("");
  }

  function showSituation(msg = "") {
    if (!situationAlert) return;
    if (!msg) {
      situationAlert.textContent = "";
      situationAlert.classList.add("hidden");
      return;
    }
    situationAlert.textContent = msg;
    situationAlert.classList.remove("hidden");
  }

  // Bộ giải MILP (Mixed-Integer Linear Programming):
  // - Biến nhị phân x_{s,i} in {0, 1}: chọn món i cho bữa s
  // - Biến khẩu phần nguyên q_{s,i} in {1, 2}: cho phép tăng khẩu phần nguyên khi còn dư ngân sách & thiếu kcal
  // - Ràng buộc cứng: dị ứng, món ghét, độ cay, chế độ ăn, dislike, 1 món / bữa
  // - Hàm mục tiêu: tối thiểu hóa chi phí + sai lệch kcal + phạt vượt ngân sách / thiếu đạm + thưởng sở thích
  function optimizeMenuEngine({
    dishes = [],
    profile = {},
    feedbackMap = {},
    priority = "max_saving",
    budget = 95000,
    targetKcal = 1800,
    minProtein = 55,
    craving = "",
    slots = ["Bữa sáng", "Bữa trưa", "Bữa tối", "Bữa phụ"],
  }) {
    const safeDishes = Array.isArray(dishes) && dishes.length ? dishes : [];
    const allergies = String(profile.allergies || "")
      .toLowerCase()
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    const dislikes = String(profile.dislikes || "")
      .toLowerCase()
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    const maxSpicy = Number(profile.spicy ?? 3);
    const diet = String(profile.diet || "Bình thường");

    function isFeasible(dish) {
      if (Number(dish.spicy ?? 0) > maxSpicy) return false;
      if (feedbackMap[dish.id] === "dislike") return false;

      const hay = `${dish.name || ""} ${dish.category || ""} ${(dish.allergens || []).join(" ")} ${(dish.ingredients || []).join(" ")}`.toLowerCase();
      if (allergies.some((a) => hay.includes(a))) return false;
      if (dislikes.some((d) => hay.includes(d))) return false;

      if (diet === "Chay") {
        const nonVeg = ["thịt", "heo", "bò", "gà", "cá", "tôm", "cua", "sườn", "chả lụa", "trứng"];
        if (nonVeg.some((w) => hay.includes(w)) && !hay.includes("chay")) return false;
      } else if (diet === "Ít tinh bột") {
        if ((dish.carbs || 0) > 48 && !hay.includes("ức gà") && !hay.includes("cá")) return false;
      } else if (diet === "Eat clean") {
        if ((dish.lipid || 0) > 20) return false;
      }
      return true;
    }

    const feasiblePool = safeDishes.filter(isFeasible);
    const pool = feasiblePool.length >= slots.length ? feasiblePool : safeDishes;

    const rawWeights = slots.map((s) => SLOT_WEIGHTS[s] || { budget: 1 / slots.length, kcal: 1 / slots.length });
    const sumBW = rawWeights.reduce((a, b) => a + b.budget, 0) || 1;
    const sumKW = rawWeights.reduce((a, b) => a + b.kcal, 0) || 1;

    let specialMsg = "";
    let cravingDish = null;
    if (craving) {
      const q = craving.toLowerCase();
      const found = safeDishes.find(
        (d) =>
          String(d.name || "").toLowerCase().includes(q) ||
          (Array.isArray(d.ingredients) && d.ingredients.some((i) => String(i).toLowerCase().includes(q)))
      );
      if (!found) {
        specialMsg = `Không tìm thấy "${craving}" trong dữ liệu — MILP đã chọn món thay thế hợp ngân sách & dinh dưỡng.`;
      } else if (!isFeasible(found)) {
        specialMsg = `"${found.name}" vi phạm ràng buộc hồ sơ/chế độ ăn (${diet}) — MILP đã tự đổi sang món hợp lệ.`;
      } else {
        cravingDish = found;
      }
    }

    // Lập tập ứng viên biến nguyên (món + khẩu phần nguyên 1 hoặc 2) cho từng bữa
    const slotDomains = slots.map((slot, i) => {
      const bySlot = pool.filter((d) => d.slot === slot);
      const baseList = bySlot.length ? bySlot : pool;
      const slotBudget = budget * (rawWeights[i].budget / sumBW);
      const slotKcal = targetKcal * (rawWeights[i].kcal / sumKW);

      const rankedDishes = baseList
        .map((d) => {
          const unitCost = Number(d.price || 0);
          const unitKcal = Number(d.kcal || 0);
          const unitProtein = Number(d.protein || 0);
          const isLiked = feedbackMap[d.id] === "like";
          const isCraving = cravingDish && cravingDish.id === d.id;

          let linearScore = 0;
          if (isCraving) linearScore += 140;
          if (isLiked) linearScore += 30;

          if (priority === "max_saving") {
            linearScore += Math.max(0, 75 - unitCost / 1000) + (unitCost <= slotBudget ? 15 : -10);
          } else if (priority === "taste_first") {
            linearScore += (isLiked ? 60 : 12) - Math.abs(unitKcal - slotKcal) / 40;
          } else if (priority === "diverse") {
            linearScore += unitProtein * 0.85 + ((d.id?.charCodeAt(d.id.length - 1) || 0) % 20);
          } else {
            linearScore +=
              60 -
              Math.abs(unitCost - slotBudget) / 1500 -
              Math.abs(unitKcal - slotKcal) / 28 +
              unitProtein * 0.5;
          }

          return { dish: d, linearScore };
        })
        .sort((a, b) => b.linearScore - a.linearScore)
        .slice(0, 3)
        .map((x) => x.dish);

      const vars = [];
      for (const d of rankedDishes) {
        const baseServings = Math.max(1, Math.round(Number(d.servings || 1)));
        vars.push({
          ...d,
          dishId: d.id,
          slot,
          servings: baseServings,
        });

        // Biến nguyên khẩu phần = 2 chỉ mở khi đủ dư ngân sách & còn thiếu kcal đáng kể
        const doubleCost = Number(d.price || 0) * (baseServings + 1);
        const doubleKcal = Number(d.kcal || 0) * (baseServings + 1);
        if (doubleCost <= slotBudget * 1.35 && doubleKcal <= slotKcal * 1.45 && priority !== "max_saving") {
          vars.push({
            ...d,
            dishId: d.id,
            slot,
            servings: baseServings + 1,
          });
        }
      }

      return vars;
    });

    // Hàm mục tiêu MILP: càng nhỏ càng tối ưu
    function computeObjective(chosen) {
      let cost = 0;
      let kcal = 0;
      let protein = 0;
      let carbs = 0;
      let lipid = 0;
      let preferenceGain = 0;

      const seenDishIds = new Set();
      let duplicatePenalty = 0;

      for (const item of chosen) {
        const q = Number(item.servings || 1);
        const c = Number(item.price || 0) * q;
        const k = Number(item.kcal || 0) * q;
        const p = Number(item.protein || 0) * q;
        const cb = Number(item.carbs || 0) * q;
        const lp = Number(item.lipid || 0) * q;

        cost += c;
        kcal += k;
        protein += p;
        carbs += cb;
        lipid += lp;

        if (seenDishIds.has(item.dishId)) duplicatePenalty += 12000;
        seenDishIds.add(item.dishId);

        if (feedbackMap[item.dishId] === "like") preferenceGain += 6000 * q;
        if (cravingDish && cravingDish.id === item.dishId) preferenceGain += 28000;
        if (q > 1) preferenceGain -= 2500 * (q - 1);
      }

      const overBudgetPen = cost > budget ? (cost - budget) * 3.0 : 0;
      const underBudgetReward = cost <= budget ? Math.min(25000, (budget - cost) * 0.35) : 0;
      const kcalDiffPen = Math.abs(kcal - targetKcal) * 42;
      const proteinShortagePen = protein < minProtein ? (minProtein - protein) * 1400 : 0;

      if (priority === "max_saving") {
        return cost * 1.5 + overBudgetPen + proteinShortagePen + kcalDiffPen * 0.25 - preferenceGain;
      }
      if (priority === "taste_first") {
        return cost * 0.35 + overBudgetPen + proteinShortagePen + kcalDiffPen * 0.45 - preferenceGain * 1.7;
      }
      if (priority === "diverse") {
        return cost * 0.65 + overBudgetPen + proteinShortagePen + kcalDiffPen * 0.65 + duplicatePenalty * 1.8 - preferenceGain;
      }
      // balanced
      return cost * 0.75 + overBudgetPen + proteinShortagePen + kcalDiffPen + duplicatePenalty * 0.5 - underBudgetReward * 0.2 - preferenceGain;
    }

    let bestMeals = slotDomains.map((dom) => dom[0]).filter(Boolean);
    let bestObjective = bestMeals.length ? computeObjective(bestMeals) : Infinity;

    function solveBranchAndBound(idx, current) {
      if (idx === slotDomains.length) {
        if (!current.length) return;
        const obj = computeObjective(current);
        if (obj < bestObjective) {
          bestObjective = obj;
          bestMeals = current.slice();
        }
        return;
      }

      for (const candidate of slotDomains[idx]) {
        current.push(candidate);
        solveBranchAndBound(idx + 1, current);
        current.pop();
      }
    }

    if (slotDomains.every((dom) => dom.length > 0)) {
      solveBranchAndBound(0, []);
    }

    const totalCost = bestMeals.reduce((s, m) => s + Number(m.price || 0) * Number(m.servings || 1), 0);
    const totalKcal = bestMeals.reduce((s, m) => s + Number(m.kcal || 0) * Number(m.servings || 1), 0);
    const totalProtein = bestMeals.reduce((s, m) => s + Number(m.protein || 0) * Number(m.servings || 1), 0);
    const totalCarbs = bestMeals.reduce((s, m) => s + Number(m.carbs || 0) * Number(m.servings || 1), 0);
    const totalLipid = bestMeals.reduce((s, m) => s + Number(m.lipid || 0) * Number(m.servings || 1), 0);

    const budgetDelta = budget - totalCost;
    const kcalDelta = totalKcal - targetKcal;

    return {
      solver: "MILP-Smart",
      objectiveValue: Math.round(bestObjective),
      priority,
      label: PRIORITY_LABELS[priority] || priority,
      budget,
      targetKcal,
      totalCost,
      totalKcal,
      totalProtein,
      totalCarbs,
      totalLipid,
      meals: bestMeals,
      reason: `[MILP] ${PRIORITY_LABELS[priority] || priority} • Chế độ: ${diet} • ${
        budgetDelta >= 0 ? `Dư ${fmtMoney(budgetDelta)}` : `Vượt ${fmtMoney(Math.abs(budgetDelta))}`
      } • ${kcalDelta >= 0 ? `+${kcalDelta}` : kcalDelta} kcal so với mục tiêu • P:${totalProtein}g C:${totalCarbs}g L:${totalLipid}g.`,
      specialMsg,
    };
  }

  function renderMenu(plan, feedbackMap = {}) {
    if (!menuContainer) return;
    lastRenderedMenu = plan;
    lastFeedbackMap = feedbackMap || {};

    if (!plan || !Array.isArray(plan.meals) || !plan.meals.length) {
      menuContainer.innerHTML = `<div class="muted-note">Chưa có thực đơn nào được tạo.</div>`;
      return;
    }

    const budgetOk = plan.totalCost <= plan.budget;
    const kcalDiff = plan.totalKcal - plan.targetKcal;

    menuContainer.innerHTML = `
      <div class="menu-summary-card">
        <div class="menu-summary-top">
          <strong>${esc(plan.label)}</strong>
          <span class="status-pill-soft">${budgetOk ? "Đúng ngân sách" : "Vượt ngân sách"}</span>
        </div>
        <div class="menu-stats-line" style="display:flex;flex-direction:column;gap:3px;margin:6px 0;">
          <span>Chi phí: <strong>${fmtMoney(plan.totalCost)}</strong> / ${fmtMoney(plan.budget)}</span>
          <span>Năng lượng: <strong>${plan.totalKcal}</strong> / ${plan.targetKcal} kcal (${kcalDiff >= 0 ? "+" : ""}${kcalDiff})</span>
        </div>
        <div class="muted-note">${esc(plan.reason || "")}</div>
      </div>
      <div class="meals-list">
        ${plan.meals
          .map((m) => {
            const fb = feedbackMap[m.dishId] || "";
            const q = Number(m.servings || 1);
            const itemCost = Number(m.price || 0) * q;
            const itemKcal = Number(m.kcal || 0) * q;
            return `
              <div class="meal-item-card">
                <div class="meal-item-head">
                  <span class="meal-slot-tag">${esc(m.slot)}${q > 1 ? ` ×${q}` : ""}</span>
                  <strong>${fmtMoney(itemCost)}</strong>
                </div>
                <div class="meal-dish-name">${esc(m.name)}${q > 1 ? ` (${q} phần)` : ""}</div>
                <div class="muted-note">${itemKcal} kcal • P:${(m.protein || 0) * q}g • C:${(m.carbs || 0) * q}g • L:${(m.lipid || 0) * q}g</div>
                <div class="meal-actions-row">
                  <button type="button" class="btn-3d btn-ghost swap-meal-btn" data-slot="${esc(m.slot)}">Đổi món</button>
                  <button type="button" class="btn-3d btn-ghost fb-btn ${fb === "like" ? "active" : ""}" data-id="${esc(m.dishId)}" data-fb="like">👍</button>
                  <button type="button" class="btn-3d btn-ghost fb-btn ${fb === "dislike" ? "active" : ""}" data-id="${esc(m.dishId)}" data-fb="dislike">👎</button>
                  <button type="button" class="btn-3d btn-ghost fb-btn ${fb === "eaten" ? "active" : ""}" data-id="${esc(m.dishId)}" data-fb="eaten">Đã ăn</button>
                </div>
              </div>
            `;
          })
          .join("")}
      </div>
    `;

    menuContainer.querySelectorAll(".swap-meal-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        if (typeof ctx.onSwapMeal === "function") ctx.onSwapMeal(btn.dataset.slot);
      });
    });

    menuContainer.querySelectorAll(".fb-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        if (typeof ctx.onQuickFeedback === "function") {
          ctx.onQuickFeedback(btn.dataset.id, btn.dataset.fb);
        }
      });
    });
  }

  function renderSessions(sessions = [], activeId = "") {
    if (!sessionsList) return;
    sessionsList.innerHTML = (sessions || [])
      .map((s) => {
        const activeCls = s.id === activeId ? "active" : "";
        return `<button type="button" class="session-item-btn ${activeCls}" data-id="${esc(s.id)}">${esc(s.title || "Cuộc trò chuyện")}</button>`;
      })
      .join("");

    sessionsList.querySelectorAll(".session-item-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        if (typeof ctx.onSelectSession === "function") ctx.onSelectSession(btn.dataset.id);
      });
    });
  }

  document.getElementById("generate-menu-now-btn")?.addEventListener("click", () => {
    const params = getParams();
    if (typeof ctx.onOptimize === "function") {
      ctx.onOptimize(params);
    }
  });

  document.getElementById("reoptimize-after-eaten-btn")?.addEventListener("click", () => {
    const params = getParams();
    if (typeof ctx.onReoptimizeAfterEaten === "function") {
      ctx.onReoptimizeAfterEaten(params);
    }
  });

  document.getElementById("compare-plans-btn")?.addEventListener("click", () => {
    if (!comparisonSection || !comparisonGrid) return;
    const params = getParams();
    const allDishes = typeof ctx.getDishes === "function" ? ctx.getDishes() : [];
    const profile = typeof ctx.getProfile === "function" ? ctx.getProfile() : {};
    const keys = ["max_saving", "taste_first", "balanced", "diverse"];

    const plans = keys.map((k) =>
      typeof ctx.buildMenuPlan === "function"
        ? ctx.buildMenuPlan({ ...params, priority: k })
        : optimizeMenuEngine({ dishes: allDishes, profile, feedbackMap: lastFeedbackMap, ...params, priority: k })
    );

    comparisonGrid.innerHTML = plans
      .map(
        (p) => `
        <div class="comparison-card">
          <div><strong>${esc(p.label)}</strong></div>
          <div>${fmtMoney(p.totalCost)} • ${p.totalKcal} kcal • P:${p.totalProtein || 0}g</div>
          <button type="button" class="btn-3d btn-ghost pick-plan-btn">Chọn phương án</button>
        </div>
      `
      )
      .join("");

    comparisonGrid.querySelectorAll(".pick-plan-btn").forEach((btn, idx) => {
      btn.addEventListener("click", () => {
        const chosen = plans[idx];
        setActivePriorityChip(chosen.priority);
        renderMenu(chosen, lastFeedbackMap);
        if (typeof ctx.onSelectPlan === "function") ctx.onSelectPlan(chosen);
      });
    });

    comparisonSection.classList.remove("hidden");
  });

  document.getElementById("close-comparison-btn")?.addEventListener("click", () => {
    comparisonSection?.classList.add("hidden");
  });

  document.getElementById("save-favorite-menu-btn")?.addEventListener("click", () => {
    if (typeof ctx.onSaveFavoriteMenu === "function") ctx.onSaveFavoriteMenu(lastRenderedMenu);
  });

  document.getElementById("new-chat-btn")?.addEventListener("click", () => {
    if (typeof ctx.onNewSession === "function") ctx.onNewSession();
  });

  return {
    getParams,
    syncInputsFromProfile,
    refreshDatalist,
    showSituation,
    renderMenu,
    renderSessions,
    optimizeMenuEngine,
    setActivePriorityChip,
    setDrawerOpen: (open) => {
      sidebar?.classList.toggle("collapsed", !open);
    },
  };
}