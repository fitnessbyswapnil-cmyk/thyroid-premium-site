/**
 * Which Cashfree events belong to the two /premium-plans forms. The bodies
 * have the shapes of Cashfree's docs; every value in them is made up, except
 * the forms' own names and numbers.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { PLANS } from "../app/premium-plans/plans.ts";
import { isPlanEvent } from "./plan-payment.ts";

const NOW: [string, number][] = [["fat-loss-11900", 436047293], ["fat-loss-9900", 436048587]];
const EARLIER: [string, number][] = [["fat-loss-5900", 427825742], ["fat-loss-7900", 427825971]];
const FORMS = [...NOW, ...EARLIER];
const order = (order_id: string, more: object = {}) => ({ type: "PAYMENT_SUCCESS_WEBHOOK", data: { order: { order_id, ...more } } });
const form = (fields: object) => ({ type: "PAYMENT_FORM_ORDER_WEBHOOK", data: { order: { order_id: "CFPay_x7Qm_ab12" }, form: fields } });

test("each plan holds its form's link and its form's number", () => {
  assert.deepEqual(
    PLANS.map((p) => [p.cashfree, p.cashfreeFormId]).sort(),
    NOW.map(([name, number]) => [`https://payments.cashfree.com/forms/${name}`, number]),
  );
});

test("an order id that holds a plan form's name is a plan's, on a payment and on both kinds of refund", () => {
  for (const [name] of FORMS) {
    for (const id of [`CFPay_${name}_ab12`, `CFPay_${name}_ab_12`, `CFPay_${name}`]) {
      assert.equal(isPlanEvent(order(id)), true, id);
      assert.equal(isPlanEvent({ type: "REFUND_STATUS_WEBHOOK", data: { refund: { order_id: id } } }), true, id);
      assert.equal(isPlanEvent({ type: "AUTO_REFUND_STATUS_WEBHOOK", data: { auto_refund: { order_id: id } } }), true, id);
    }
  }
});

test("an event that names a plan form by number, name or address is a plan's, whatever its order id", () => {
  for (const [name, number] of FORMS) {
    for (const tag of [number, String(number)]) {
      assert.equal(isPlanEvent(order("CFPay_x7Qm_ab12", { order_tags: { cf_form_id: tag } })), true);
      assert.equal(isPlanEvent(form({ cf_form_id: tag })), true);
      assert.equal(isPlanEvent(form({ form_id: tag })), true);
    }
    assert.equal(isPlanEvent(form({ form_id: name })), true);
    // The older form message (lib/cashfree-payload FORM) names the form directly under data.
    for (const fields of [{ form_id: name }, { form_id: String(number) }, { cf_form_id: number }]) {
      assert.equal(isPlanEvent({ data: { ...fields, customer_details: {}, payment_status: "SUCCESS" } }), true, JSON.stringify(fields));
    }
    for (const end of ["", "/", "?from=page"]) {
      assert.equal(isPlanEvent(form({ form_url: `https://payments.cashfree.com/forms/${name}${end}` })), true, end);
    }
  }
});

test("any other form, an id with no form name, and a plan's price or phone alone are not a plan's", () => {
  const others = [
    order("CFPay_x7Qm_ab12", { order_amount: 5900, order_tags: null, customer_details: { customer_phone: "9811100001" } }),
    order("CFPay_thyroid_ab12"),
    order("CFPay_PersonalizThyroid_Fat_Lo_ab12"),
    order("CFPay_fat-loss-59001_ab12"),
    order("CFPay_fat-loss-99001_ab12"),
    order("CFPay_fat-loss-1190_ab12"),
    // A coaching form whose name only begins like a plan form's.
    order("CFPay_fat-loss-5900-x_ab12", { order_tags: { cf_form_id: 427999999 } }),
    order("CFPay_fat-loss-7900-emi_ab12"),
    order("CFPay_fat-loss-11900-emi_ab12"),
    { data: { form_id: "fat-loss-5900-x", customer_details: {}, payment_status: "SUCCESS" } },
    order("CFPay_new-fat-loss-5900_ab12"),
    order("order_5900", { order_tags: { cf_form_id: 4278257421, cf_link_id: 427825742 } }),
    form({ cf_form_id: 2011640, form_id: "my-form-1", form_url: "https://payments.cashfree.com/forms/my-form-1" }),
    form({ form_id: "fat-loss-5900-old", form_url: "https://payments.cashfree.com/forms/fat-loss-5900-old" }),
  ];
  for (const body of others) assert.equal(isPlanEvent(body), false, JSON.stringify(body));
});

test("a body of any shape is answered, never thrown on", () => {
  const odd = { toString: 1, valueOf: 1 };
  for (const v of [undefined, null, "", "CFPay_fat-loss-5900_ab12", 427825742, true, [], {}, [[]], odd]) {
    const bodies = [
      v, { data: v }, { data: { order: v, refund: v, auto_refund: v, form: v } }, { data: { order: { order_tags: v } } },
      { data: { order: { order_id: odd, order_tags: { cf_form_id: odd } }, form: { form_id: [v], form_url: odd } } },
    ];
    for (const body of bodies) assert.equal(isPlanEvent(body), false);
  }
});
