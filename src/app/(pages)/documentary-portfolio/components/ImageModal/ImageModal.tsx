"use client";

import React from "react";
import {
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { ImageLikeButton } from "@/components/features/likes";
import {
  useOrdersQuery,
  useCancelOrder,
  BuyPrintSection,
  OrderStatusSection,
  BuyPrintForm,
  type BuyPrintFormHandle,
} from "@/components/features/buy-print";
import { cn } from "@/lib/utils";
import type { GalleryImage } from "../../imageList";

import { ImageViewer } from "./ImageViewer";
import { ImageMetadata } from "./ImageMetadata";
import { ImageNavButtons } from "./ImageNavButtons";
import { ShareButton } from "./ShareButton";
import { BuyPrintButton } from "./BuyPrintButton";
import { RazorpayScriptLoader } from "./RazorpayScriptLoader";

interface ImageModalProps {
  image: GalleryImage;
  onPrev?: () => void;
  onNext?: () => void;
  direction?: number;
  showBuyForm: boolean;
  onShowBuyFormChange: (show: boolean) => void;
  onRazorpayOpenChange: (open: boolean) => void;
}

export function ImageModal({
  image,
  onPrev,
  onNext,
  direction = 0,
  showBuyForm,
  onShowBuyFormChange,
  onRazorpayOpenChange,
}: ImageModalProps) {
  const likePath = `/documentary-portfolio?image=${encodeURIComponent(image.filename)}`;
  const buyFormRef = React.useRef<BuyPrintFormHandle>(null);
  const {
    orders,
    loading: orderLoading,
    refresh: refreshOrder,
  } = useOrdersQuery(image.filename, showBuyForm);
  const { cancelOrder } = useCancelOrder();

  const handleOrderComplete = React.useCallback(() => {
    refreshOrder();
  }, [refreshOrder]);

  const handleCancelOrder = React.useCallback(
    async (orderId: string) => {
      const result = await cancelOrder(orderId);
      if (result.success) refreshOrder();
      return result;
    },
    [cancelOrder, refreshOrder],
  );

  const handlePayButton = () => {
    if (showBuyForm) {
      buyFormRef.current?.submit();
    } else {
      onShowBuyFormChange(true);
    }
  };

  return (
    <div className="flex max-h-[90vh] flex-col overflow-hidden">
      <DialogHeader className="shrink-0">
        <DialogTitle>Image Details</DialogTitle>
      </DialogHeader>

      <div className="flex-1 overflow-y-auto">
        <div className="flex w-full flex-col items-center">
          <div className="w-full space-y-2 p-4">
            <div
              className={cn(
                showBuyForm &&
                  "flex flex-col gap-2 lg:grid lg:grid-cols-[3fr_1fr]",
              )}
            >
              <ImageViewer
                image={image}
                onPrev={onPrev}
                onNext={onNext}
                direction={direction}
                showBuyForm={showBuyForm}
              />
              <ImageMetadata image={image} />
            </div>
            <ImageNavButtons onPrev={onPrev} onNext={onNext} />

            <OrderStatusSection
              orders={orders}
              loading={orderLoading}
              onCancelOrder={handleCancelOrder}
            />

            <BuyPrintSection
              image={image}
              show={showBuyForm}
              onShowChange={onShowBuyFormChange}
              onRazorpayOpenChange={onRazorpayOpenChange}
              onOrderComplete={handleOrderComplete}
              buyFormRef={buyFormRef}
            />
          </div>
        </div>
      </div>

      <DialogFooter className="h-fit px-4">
        <div className="flex h-8 w-full flex-row items-center justify-center gap-1">
          <BuyPrintButton showBuyForm={showBuyForm} onClick={handlePayButton} />
          <ImageLikeButton pathName={likePath} />
          <ShareButton />
        </div>
      </DialogFooter>

      <RazorpayScriptLoader />
    </div>
  );
}
