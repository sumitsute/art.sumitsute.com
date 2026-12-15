import type { SupabaseClient } from "@supabase/supabase-js";
import type { OrderRow, OrderEventRow, InsertEventInput } from "./types";

export interface CreatePendingOrderInput {
  user_id: string;
  image_filename: string;
  image_src: string;
  image_title: string;
  amount_paise: number;
  currency: string;
  print_size: string;
  razorpay_order_id: string;
  shipping_name: string;
  shipping_phone: string;
  shipping_email: string;
  shipping_address: string;
  shipping_city: string;
  shipping_pincode: string;
  shipping_state: string;
}

export interface UpdateToPaidInput {
  orderId: string;
  paymentId: string;
  signature: string;
  paidAt: string;
}

export const OrderRepository = {
  /** This buyer's pending orders for one image, newest first. */
  async findPendingByUserAndImage(
    supabase: SupabaseClient,
    userId: string,
    imageFilename: string,
  ): Promise<{ data: OrderRow[]; error: any }> {
    const { data, error } = await supabase
      .from("orders")
      .select("*")
      .eq("user_id", userId)
      .eq("image_filename", imageFilename)
      .eq("status", "pending")
      .order("created_at", { ascending: false });

    if (error) return { data: [], error };
    return { data: data as OrderRow[], error: null };
  },

  /**
   * Cancels the given orders, but only those that belong to this buyer and
   * are still pending. Returns the rows it actually cancelled.
   */
  async cancelPendingByIds(
    supabase: SupabaseClient,
    userId: string,
    orderIds: readonly string[],
  ): Promise<{ data: OrderRow[]; error: any }> {
    if (orderIds.length === 0) return { data: [], error: null };

    const { data, error } = await supabase
      .from("orders")
      .update({ status: "cancelled", cancelled_at: new Date().toISOString() })
      .eq("user_id", userId)
      .eq("status", "pending")
      .in("id", [...orderIds])
      .select("*");

    if (error) return { data: [], error };
    return { data: data as OrderRow[], error: null };
  },

  async findAllByUserAndImage(
    supabase: SupabaseClient,
    userId: string,
    imageFilename: string,
  ): Promise<{ data: OrderRow[]; error: any }> {
    const { data, error } = await supabase
      .from("orders")
      .select("*")
      .eq("user_id", userId)
      .eq("image_filename", imageFilename)
      .order("created_at", { ascending: false });

    if (error) return { data: [], error };
    return { data: data as OrderRow[], error: null };
  },

  async findById(
    supabase: SupabaseClient,
    userId: string,
    orderId: string,
  ): Promise<{ data: OrderRow | null; error: any }> {
    const { data, error } = await supabase
      .from("orders")
      .select("*")
      .eq("id", orderId)
      .eq("user_id", userId)
      .single();

    if (error) return { data: null, error };
    return { data: data as OrderRow, error: null };
  },

  async findByRazorpayOrderId(
    supabase: SupabaseClient,
    razorpayOrderId: string,
  ): Promise<OrderRow | null> {
    const { data, error } = await supabase
      .from("orders")
      .select("*")
      .eq("razorpay_order_id", razorpayOrderId)
      .maybeSingle();

    if (error || !data) return null;
    return data as OrderRow;
  },

  async insertPending(
    supabase: SupabaseClient,
    input: CreatePendingOrderInput,
  ): Promise<{ data: { id: string } | null; error: any }> {
    const result = await supabase
      .from("orders")
      .insert({
        user_id: input.user_id,
        image_filename: input.image_filename,
        image_src: input.image_src,
        image_title: input.image_title,
        amount_paise: input.amount_paise,
        currency: input.currency,
        print_size: input.print_size,
        razorpay_order_id: input.razorpay_order_id,
        status: "pending",
        shipping_name: input.shipping_name,
        shipping_phone: input.shipping_phone,
        shipping_email: input.shipping_email,
        shipping_address: input.shipping_address,
        shipping_city: input.shipping_city,
        shipping_pincode: input.shipping_pincode,
        shipping_state: input.shipping_state,
      })
      .select("id")
      .single();

    if (result.error) return { data: null, error: result.error };
    return { data: result.data as { id: string }, error: null };
  },

  async updateToPaid(
    supabase: SupabaseClient,
    input: UpdateToPaidInput,
  ): Promise<{ data: OrderRow | null; error: any; raceRecovered?: boolean }> {
    const updates: Record<string, unknown> = {
      status: "paid",
      paid_at: input.paidAt,
    };

    // Only overwrite payment/signature when provided (webhook may not have them)
    if (input.paymentId) updates.razorpay_payment_id = input.paymentId;
    if (input.signature) updates.razorpay_signature = input.signature;

    const { data, error } = await supabase
      .from("orders")
      .update(updates)
      .eq("id", input.orderId)
      .eq("status", "pending")
      .select("*")
      .single();

    if (error) {
      if (error.code === "PGRST116") {
        const { data: currentOrder } = await supabase
          .from("orders")
          .select("*")
          .eq("id", input.orderId)
          .maybeSingle();

        if (currentOrder?.status === "paid") {
          return { data: currentOrder as OrderRow, error: null, raceRecovered: true };
        }
      }
      return { data: null, error };
    }

    return { data: data as OrderRow, error: null };
  },

  async insertEvent(
    supabase: SupabaseClient,
    input: InsertEventInput,
  ): Promise<{ data: OrderEventRow | null; error: any }> {
    const { data, error } = await supabase
      .from("order_events")
      .insert({
        order_id: input.order_id,
        event: input.event,
        metadata: input.metadata ?? {},
      })
      .select("*")
      .single();

    if (error) return { data: null, error };
    return { data: data as OrderEventRow, error: null };
  },

  async findEventsByOrderId(
    supabase: SupabaseClient,
    orderId: string,
  ): Promise<{ data: OrderEventRow[]; error: any }> {
    const { data, error } = await supabase
      .from("order_events")
      .select("*")
      .eq("order_id", orderId)
      .order("created_at", { ascending: true });

    if (error) return { data: [], error };
    return { data: data as OrderEventRow[], error: null };
  },

  async findEventByMetadataKey(
    supabase: SupabaseClient,
    key: string,
    value: string,
  ): Promise<OrderEventRow | null> {
    const { data, error } = await supabase
      .from("order_events")
      .select("*")
      .eq(`metadata->>${key}`, value)
      .maybeSingle();

    if (error || !data) return null;
    return data as OrderEventRow;
  },

  async updateToCancelled(
    supabase: SupabaseClient,
    orderId: string,
  ): Promise<{ data: OrderRow | null; error: any }> {
    const { data, error } = await supabase
      .from("orders")
      .update({
        status: "cancelled",
        cancelled_at: new Date().toISOString(),
      })
      .eq("id", orderId)
      .eq("status", "pending")
      .select("*")
      .single();

    if (error) return { data: null, error };
    return { data: data as OrderRow, error: null };
  },

  /**
   * `refund.processed`: refunding → refunded. `data` is null when the order
   * was no longer refunding.
   */
  async updateToRefunded(
    supabase: SupabaseClient,
    orderId: string,
  ): Promise<{ data: OrderRow | null; error: unknown }> {
    const { data, error } = await supabase
      .from("orders")
      .update({ status: "refunded" })
      .eq("id", orderId)
      .eq("status", "refunding")
      .select("*")
      .maybeSingle();

    if (error) return { data: null, error };
    return { data: (data as OrderRow | null) ?? null, error: null };
  },
};
