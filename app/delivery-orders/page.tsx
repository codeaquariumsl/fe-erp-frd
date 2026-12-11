"use client"

import { useState, useEffect, useMemo, useCallback } from "react"
import * as XLSX from "xlsx"
import { ERPLayout } from "@/components/layouts/erp-layout"
import { deliveryOrdersApi, salesOrdersApi, driversApi, vehiclesApi, routesApi, storesApi, Store, stockApi } from "@/lib/api"
import { toastr } from "@/lib/toastr"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Badge } from "@/components/ui/badge"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Plus, Search, MoreHorizontal, Truck, MapPin, Clock, CheckCircle, CheckCircle2, AlertTriangle, Eye, Edit, Trash2, Route, Printer, FileText, BarChart3, X, Package, Send, CircleDot, HourglassIcon, Loader2, Check, ChevronsUpDown, FileDown, XCircle } from "lucide-react"
import { format } from "date-fns"
import jsPDF from "jspdf"
import autoTable from "jspdf-autotable"
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger } from "@/components/ui/alert-dialog"
import { cn } from "@/lib/utils"
import { CustomerSelect } from "@/components/customer/customer-select"
import { customersApi, type Customer } from "@/lib/api"
import { useAuth } from "@/lib/auth"

export default function DeliveryOrdersPage() {
  const { hasPermission } = useAuth()

  // Core delivery orders state
  const [deliveryOrders, setDeliveryOrders] = useState<any[]>([])
  const [totalOrders, setTotalOrders] = useState(0)
  const [totalPages, setTotalPages] = useState(0)
  const [summary, setSummary] = useState<any>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState("")

  // State for approved selection and summary
  const [selectedApprovedIds, setSelectedApprovedIds] = useState<any[]>([]);
  const [selectedOrdersMap, setSelectedOrdersMap] = useState<{ [id: string]: any }>({});
  const [showApprovedSummaryDialog, setShowApprovedSummaryDialog] = useState(false);
  const [summarizedItems, setSummarizedItems] = useState<any[]>([]);
  const [creatingSummary, setCreatingSummary] = useState(false);
  const [createdSummaryCode, setCreatedSummaryCode] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);

  // Helper to get selected order objects across all pages
  const getSelectedOrders = useCallback(() => {
    return (selectedApprovedIds || [])
      .map(id => selectedOrdersMap[id] || deliveryOrders.find((o: any) => o.id === id))
      .filter(Boolean);
  }, [selectedApprovedIds, selectedOrdersMap, deliveryOrders]);

  // Show summary dialog for selected approved orders
  const handleShowSummaryDialog = async () => {
    let currentMap = { ...selectedOrdersMap };
    const missingIds = (selectedApprovedIds || []).filter(
      id => !currentMap[id] && !deliveryOrders.some((o: any) => o.id === id)
    );

    if (missingIds.length > 0) {
      try {
        const fetchedOrders = await Promise.all(missingIds.map(id => deliveryOrdersApi.getById(id)));
        fetchedOrders.forEach((order: any) => {
          if (order && order.id) {
            currentMap[order.id] = order;
          }
        });
        setSelectedOrdersMap(currentMap);
      } catch (err) {
        console.error("Failed to fetch missing selected orders:", err);
      }
    }

    const selectedOrders = (selectedApprovedIds || [])
      .map(id => currentMap[id] || deliveryOrders.find((o: any) => o.id === id))
      .filter(Boolean);

    const itemMap: Record<string, { itemName: string; totalQty: number; freeQty: number }> = {};
    selectedOrders.forEach((order: any) => {
      (order.DeliveryOrderItems || []).forEach((item: any) => {
        const key = item.itemId;
        if (!itemMap[key]) {
          itemMap[key] = { itemName: item.Item?.name || item.itemName || "Unknown Item", totalQty: 0, freeQty: 0 };
        }
        itemMap[key].totalQty += Number(item.qty || 0);
        itemMap[key].freeQty += Number(item.freeQty || item.freeIssueQty || 0);
      });
    });
    console.log("Summarized items across all pages:", itemMap);

    setSummarizedItems(Object.values(itemMap));
    setShowApprovedSummaryDialog(true);
  };

  // Create summary for backend
  const handleCreateSummary = async () => {
    setCreatingSummary(true);
    try {
      console.log('Calling createSummary with orderIds:', selectedApprovedIds);

      // Send orderIds to backend API endpoint
      const resp = await deliveryOrdersApi.createSummary({ orderIds: selectedApprovedIds }) as any;
      console.log('createSummary response:', resp);

      // Handle the response structure from backend
      const summaryCode = resp?.code || resp?.summary?.code || `DOS-${Date.now()}`;
      setCreatedSummaryCode(summaryCode);

      console.log(`Summary created successfully: ${summaryCode}, Items: ${resp?.itemsCreated || 0}`);
      await fetchDeliveryOrders()
    } catch (err: any) {
      console.error('Summary creation failed:', err);
      toastr.error(err.message || "Failed to create summary");
    } finally {
      setCreatingSummary(false);
    }
  };

  // Print PDF handler - Delivery Order Summary (Same Layout as printInvoice)
  const handlePrintSummaryPDF = () => {
    const doc = new jsPDF();
    const pageWidth = doc.internal.pageSize.width;
    const pageHeight = doc.internal.pageSize.height;
    const margin = 15;

    // Helper: Right align text
    const rightText = (text: string, y: number, x: number = pageWidth - margin, options: any = {}) => {
      doc.text(text, x, y, { align: "right", ...options });
    };

    let yPos = 20;

    // 1. Header Section (Logo + Company Details)
    try {
      doc.setFillColor(253, 203, 88); // Yellowish circle
      doc.circle(margin + 15, yPos + 5, 15, "F");
      doc.addImage("/assets/fruit_easy_logo.png", "PNG", margin, yPos - 10, 30, 30);
    } catch (e) {
      console.error("Failed to add logo:", e);
      doc.setFillColor(253, 203, 88);
      doc.circle(margin + 15, yPos + 5, 15, "F");
      doc.setTextColor(255, 255, 255);
      doc.setFontSize(16);
      doc.setFont("helvetica", "bold");
      doc.text("fe", margin + 10, yPos + 2);
      doc.setFontSize(8);
      doc.text("FRUIT", margin + 8, yPos + 6);
      doc.text("eazy", margin + 9, yPos + 10);
    }

    // Right Header
    const selectedOrders = getSelectedOrders();
    const isPending = selectedOrders.length > 0 && selectedOrders.every((o: any) => o.status === "Pending");

    doc.setFont("helvetica", "normal");
    doc.setFontSize(26);
    doc.setTextColor(0, 0, 0);
    rightText(`Delivery Summary ${isPending ? "(PENDING)" : ""}`, yPos);

    yPos += 8;
    doc.setFontSize(10);
    doc.setFont("helvetica", "bold");
    rightText(createdSummaryCode ? `# ${createdSummaryCode}` : `# DOS-${format(new Date(), 'yyyyMMdd-HHmm')}`, yPos);

    // Company Details (Left)
    yPos = 50;
    doc.setTextColor(0, 0, 0);
    doc.setFontSize(10);
    doc.setFont("helvetica", "bold");
    doc.text("Fruit Eazy", margin, yPos);

    yPos += 5;
    doc.setFontSize(9);
    doc.setFont("helvetica", "normal");
    doc.setTextColor(80, 80, 80);
    doc.text("No. 358,", margin, yPos);
    yPos += 4;
    doc.text("Jana Jaya City Mall,", margin, yPos);
    yPos += 4;
    doc.text("Rajagiriya Western Province", margin, yPos);
    yPos += 4;
    doc.text("SriLanka", margin, yPos);
    yPos += 4;
    doc.text("0744118869", margin, yPos);
    yPos += 4;
    doc.text("office@ceyloncarb.com", margin, yPos);

    // Summary Details (Right Info Block)
    const billToY = 50;
    let rightY = billToY;
    const labelX = pageWidth - margin - 45;
    const valueX = pageWidth - margin;

    doc.setFontSize(9);
    doc.setFont("helvetica", "normal");
    doc.setTextColor(80, 80, 80);

    doc.text("Generated Date :", labelX, rightY, { align: "right" });
    rightText(format(new Date(), 'dd MMM yyyy'), rightY, valueX);

    rightY += 6;
    doc.text("Generated Time :", labelX, rightY, { align: "right" });
    rightText(format(new Date(), 'HH:mm:ss'), rightY, valueX);

    rightY += 6;
    doc.text("Selected Orders :", labelX, rightY, { align: "right" });
    rightText(selectedApprovedIds.length.toString(), rightY, valueX);

    rightY += 6;
    doc.text("Total Items :", labelX, rightY, { align: "right" });
    rightText(summarizedItems.length.toString(), rightY, valueX);

    yPos = Math.max(yPos + 10, rightY + 10);

    // Table Header
    doc.setFillColor(60, 60, 60);
    doc.rect(margin, yPos, pageWidth - (margin * 2), 8, 'F');

    const cols = [
      { label: "#", x: margin + 5, align: "center" },
      { label: "Item & Description", x: margin + 15, align: "left" },
      { label: "Billed Qty", x: pageWidth - margin - 70, align: "right" },
      { label: "Free Qty", x: pageWidth - margin - 35, align: "right" },
      { label: "Total Qty", x: pageWidth - margin - 5, align: "right" }
    ];

    doc.setFontSize(9);
    doc.setFont("helvetica", "normal");
    doc.setTextColor(255, 255, 255);

    cols.forEach(c => {
      doc.text(c.label, c.x, yPos + 5, { align: c.align as "left" | "right" | "center" });
    });

    yPos += 12;
    doc.setTextColor(0, 0, 0);

    // Table Rows
    summarizedItems.forEach((item: any, index: number) => {
      if (yPos > pageHeight - 30) {
        doc.addPage();
        yPos = 20;

        doc.setFillColor(60, 60, 60);
        doc.rect(margin, yPos, pageWidth - (margin * 2), 8, 'F');
        doc.setFontSize(9);
        doc.setFont("helvetica", "normal");
        doc.setTextColor(255, 255, 255);
        cols.forEach(c => {
          doc.text(c.label, c.x, yPos + 5, { align: c.align as "left" | "right" | "center" });
        });
        yPos += 12;
        doc.setTextColor(0, 0, 0);
      }

      const itemName = item.itemName || "Unknown Item";
      const totalQty = Number(item.totalQty || 0);
      const freeQty = Number(item.freeQty || 0);
      const overallQty = totalQty + freeQty;

      doc.setFontSize(9);
      doc.setFont("helvetica", "normal");

      // Index
      doc.text((index + 1).toString(), cols[0].x, yPos, { align: "center" });

      // Item Name
      const itemLines = doc.splitTextToSize(itemName, 80);
      doc.text(itemLines[0], cols[1].x, yPos);

      // Billed Qty
      doc.text(totalQty.toLocaleString('en-US') + " pcs", cols[2].x, yPos, { align: "right" });

      // Free Qty
      doc.text(freeQty > 0 ? `+${freeQty}` : "0", cols[3].x, yPos, { align: "right" });

      // Total Qty
      doc.setFont("helvetica", "bold");
      doc.text(overallQty.toLocaleString('en-US') + " pcs", cols[4].x, yPos, { align: "right" });

      yPos += 2;
      doc.setDrawColor(220, 220, 220);
      doc.line(margin, yPos, pageWidth - margin, yPos);
      yPos += 6;
    });

    // Save
    const filename = `Delivery-Summary-${format(new Date(), 'yyyy-MM-dd-HHmm')}.pdf`;
    doc.save(filename);
  };
  // Approve handler
  const handleApproveOrder = async (order: any) => {
    if (!order?.id) return;
    setApproveLoading(true)
    try {
      await deliveryOrdersApi.approveReject(order.id, { status: "Approved" });
      // Reload delivery orders
      await fetchDeliveryOrders();
      setViewDialogOpen(false);
      toastr.success("Delivery order approved successfully");
    } catch (err: any) {
      toastr.error(err.message || "Failed to approve delivery order");
    } finally {
      setApproveLoading(false)
    }
  }

  // Finalize delivery handler for In Transit orders
  const handleFinalizeDelivery = async () => {
    if (!selectedOrder?.id) return;

    // Validate quantities first
    if (!validateQuantities()) {
      return;
    }

    setFinalizeLoading(true)
    setFinalizeError("")

    try {
      // Prepare the payload for finalization
      const finalizationData = {
        deliveryOrderId: selectedOrder.id,
        items: selectedOrder.DeliveryOrderItems.map((item: any) => {
          const quantities = itemQuantities[item.id] || {
            acceptedQty: item.qty,
            rejectedQty: 0,
            damagedQty: 0,
            weightDiffQty: 0
          }

          return {
            itemId: item.itemId,
            acceptedQty: quantities.acceptedQty,
            rejectedQty: quantities.rejectedQty,
            damagedQty: quantities.damagedQty,
            weightDiffQty: quantities.weightDiffQty
          }
        })
      }

      // Call the finalize API
      await deliveryOrdersApi.finalize(finalizationData)

      // Reload delivery orders and close dialog
      await fetchDeliveryOrders()
      setViewDialogOpen(false)

      // Reset state
      setItemQuantities({})

    } catch (err: any) {
      setFinalizeError(err.message || "Failed to finalize delivery order")
    } finally {
      setFinalizeLoading(false)
    }
  }

  // Confirm delivery handler for Finalized orders
  const handleConfirmDelivered = async () => {
    if (!selectedOrder?.id) return;

    setConfirmLoading(true)
    setConfirmError("")

    try {
      // Call the confirm-delivered API
      await deliveryOrdersApi.confirmDelivered({ deliveryOrderId: selectedOrder.id })

      // Reload delivery orders and close dialog
      await fetchDeliveryOrders()
      setViewDialogOpen(false)

    } catch (err: any) {
      setConfirmError(err.message || "Failed to confirm delivery")
    } finally {
      setConfirmLoading(false)
    }
  }

  // Print PDF handler - Delivery Note Format
  const handlePrintPDF = (order: any) => {
    const doc = new jsPDF();
    const pageWidth = doc.internal.pageSize.width;
    const pageHeight = doc.internal.pageSize.height;
    const margin = 15;

    // 1. Header Section (Logo + Company Details)
    let yPos = 20;

    // Logo
    try {
      // Using the logo from the public assets folder
      doc.setFillColor(253, 203, 88); // Yellowish circle
      doc.circle(margin + 15, yPos + 5, 15, "F");
      doc.addImage("/assets/fruit_easy_logo.png", "PNG", margin, yPos - 10, 30, 30);
    } catch (e) {
      console.error("Failed to add logo to PDF:", e);
      doc.setFillColor(253, 203, 88); // Yellowish circle
      doc.circle(margin + 15, yPos + 5, 15, "F");
      doc.setTextColor(255, 255, 255);
      doc.setFontSize(16);
      doc.setFont("helvetica", "bold");
      doc.text("fe", margin + 10, yPos + 2);
      doc.setFontSize(8);
      doc.text("FRUIT", margin + 8, yPos + 6);
      doc.text("eazy", margin + 9, yPos + 10);
    }

    yPos += 30;

    // Company Details
    doc.setTextColor(0, 0, 0);
    doc.setFontSize(10);
    doc.setFont("helvetica", "bold");
    doc.text("Fruit Eazy", margin, yPos);
    yPos += 5;
    doc.setFontSize(9);
    doc.setFont("helvetica", "normal");
    doc.text("No. 358,", margin, yPos);
    yPos += 4;
    doc.text("Jana Jaya City Mall,", margin, yPos);
    yPos += 4;
    doc.text("Rajagiriya Western Province", margin, yPos);
    yPos += 4;
    doc.text("SriLanka", margin, yPos);
    yPos += 4;
    doc.text("0744118869", margin, yPos);
    yPos += 4;
    doc.text("office@ceyloncarb.com", margin, yPos);

    // DELIVERY NOTE title
    doc.setFontSize(24);
    doc.setTextColor(0, 0, 0);
    doc.text("DELIVERY NOTE", pageWidth - margin, 25, { align: "right" });

    // INV Number
    doc.setFontSize(10);
    doc.setFont("helvetica", "bold");
    doc.text(`# ${order.doNumber || order.SalesOrder?.invoiceNumber || "INV-000"}`, pageWidth - margin, 32, { align: "right" });

    // Balance Due
    // doc.setFontSize(9);
    // doc.text("Balance Due", pageWidth - margin, 42, { align: "right" });
    // doc.setFontSize(12);
    // doc.text("LKR0.00", pageWidth - margin, 48, { align: "right" }); // Assuming 0.00 since it's a delivery note unless order has balance

    yPos += 15;

    // Bill To & Delivery To
    const billToY = yPos;
    doc.setFontSize(10);
    doc.setFont("helvetica", "normal");
    doc.text("Bill To", margin, billToY);

    doc.setFont("helvetica", "bold");
    const customerName = order.SalesOrder?.Customer?.name || order.Customer?.name || "-";
    doc.text(customerName, margin, billToY + 5);

    doc.setFont("helvetica", "normal");
    const customerAddress = order.SalesOrder?.Customer?.address || order.Customer?.address || "";
    const billAddressLines = doc.splitTextToSize(customerAddress, 80);
    doc.text(billAddressLines, margin, billToY + 10);

    const deliveryToY = billToY + 5 + (billAddressLines.length * 5) + 10;
    doc.text("Delivery To", margin, deliveryToY);

    const shipName = order.SalesOrder?.Customer?.name || order.Customer?.name || "-";
    const deliveryAddress = order.deliveryAddress || customerAddress;
    const shipAddressLines = doc.splitTextToSize(deliveryAddress, 80);

    doc.setFont("helvetica", "normal");
    doc.text(shipName, margin, deliveryToY + 5);
    doc.text(shipAddressLines, margin, deliveryToY + 10);

    yPos = deliveryToY + 5 + (shipAddressLines.length * 5) + 15;

    // Date
    const dateY = yPos - 10;
    doc.setFontSize(10);
    doc.text("Date :", pageWidth - 50, dateY, { align: "right" });
    doc.text(order.deliveryDate ? format(new Date(order.deliveryDate), "dd MMM yyyy") : format(new Date(), "dd MMM yyyy"), pageWidth - margin, dateY, { align: "right" });

    // Table Data
    const tableBody: any[] = [];
    if (order.DeliveryOrderItems && order.DeliveryOrderItems.length > 0) {
      order.DeliveryOrderItems.forEach((item: any, index: number) => {
        const itemName = item.Item?.name || item.itemName || "-";
        const qty = parseFloat(item.qty).toFixed(2);
        tableBody.push([
          (index + 1).toString(),
          itemName,
          qty
        ]);
      });
    }

    autoTable(doc, {
      startY: yPos,
      head: [['#', 'Item & Description', 'Qty']],
      body: tableBody,
      theme: 'grid',
      headStyles: {
        fillColor: [50, 50, 50],
        textColor: 255,
        fontStyle: 'normal',
        halign: 'left'
      },
      columnStyles: {
        0: { cellWidth: 15, halign: 'center' },
        1: { cellWidth: 'auto' },
        2: { cellWidth: 25, halign: 'right' }
      },
      styles: {
        fontSize: 9,
        lineColor: [200, 200, 200],
        lineWidth: 0.1
      },
      alternateRowStyles: {
        fillColor: [255, 255, 255]
      },
      margin: { left: margin, right: margin }
    });

    // Notes & Footer
    let finalY = (doc as any).lastAutoTable.finalY + 15;

    if (finalY > pageHeight - 60) {
      doc.addPage();
      finalY = 20;
    }

    doc.setFontSize(11);
    doc.setFont("helvetica", "normal");
    doc.text("Notes", margin, finalY);

    finalY += 6;
    doc.setFontSize(9);
    doc.text("Bank Details", margin, finalY);

    finalY += 6;
    doc.text("Account Name: Ceylon Carb Private Limited", margin, finalY);
    finalY += 4;
    doc.text("Bank: National Development Bank (NDB)", margin, finalY);
    finalY += 4;
    doc.text("Bank Brach: Kohuwela", margin, finalY);
    finalY += 4;
    doc.text("Account Number: 111000305711", margin, finalY);

    finalY += 10;
    const notesText = "- Goods must be checked at the time of delivery. By signing the delivery note, the customer confirms that the items have been received in good condition and as per the invoice.";
    const notesLines = doc.splitTextToSize(notesText, pageWidth - (margin * 2));
    doc.text(notesLines, margin, finalY);

    finalY += (notesLines.length * 5) + 15;

    if (finalY > pageHeight - 20) {
      doc.addPage();
      finalY = 20;
    }

    doc.text("Authorized Signature", margin, finalY);
    doc.line(margin + 32, finalY, margin + 90, finalY);

    // Save
    const fileName = `DeliveryNote_${order.doNumber || "Draft"}_${format(new Date(), 'yyyyMMdd')}.pdf`;
    doc.save(fileName);
  }

  // Delivery Order Summary generation
  const [summaryDialogOpen, setSummaryDialogOpen] = useState(false)
  const [summaryLoading, setSummaryLoading] = useState(false)
  const [summaryError, setSummaryError] = useState("")
  const [summaryData, setSummaryData] = useState<any>(null)
  const [summaryFilters, setSummaryFilters] = useState({
    routeId: "",
    deliveryDate: format(new Date(), "yyyy-MM-dd"),
    drivername: "",
    vehiclename: "",
  })
  useEffect(() => {
    setSummaryData(null);
    setSummaryError("");
  }, [summaryFilters]);

  // Handle summary dialog open/close with data clearing
  const handleSummaryDialogChange = (open: boolean) => {
    setSummaryDialogOpen(open)

    if (open) {
      // Clear previous data when opening the dialog
      setSummaryData(null)
      setSummaryError("")
      setSummaryFilters({
        routeId: "",
        deliveryDate: format(new Date(), "yyyy-MM-dd"),
        drivername: "",
        vehiclename: "",
      })
    }
  }

  const handlePrintSummary = () => {
    if (!summaryData) return

    const doc = new jsPDF()
    const pageWidth = doc.internal.pageSize.width
    const pageHeight = doc.internal.pageSize.height

    // Colors
    const primaryColor: [number, number, number] = [37, 99, 235]
    const grayColor: [number, number, number] = [156, 163, 175]
    const lightGrayColor: [number, number, number] = [243, 244, 246]
    const successColor: [number, number, number] = [34, 197, 94]

    // Header Section
    doc.setFillColor(...primaryColor)
    doc.rect(0, 0, pageWidth, 30, 'F')

    // Company Name
    doc.setTextColor(255, 255, 255)
    doc.setFontSize(20)
    doc.setFont('helvetica', 'bold')
    doc.text('Code Aqua ERP Solutions', 20, 20)

    // Document title
    doc.setFontSize(12)
    doc.setFont('helvetica', 'normal')
    doc.text('Stock Release Summary', pageWidth - 20, 20, { align: 'right' })

    let yPos = 50
    doc.setTextColor(0, 0, 0)

    // Summary Filters Section
    doc.setFillColor(...lightGrayColor)
    doc.rect(20, yPos - 5, pageWidth - 40, 25, 'F')
    doc.setDrawColor(...grayColor)
    doc.rect(20, yPos - 5, pageWidth - 40, 25, 'S')

    doc.setFontSize(12)
    doc.setFont('helvetica', 'bold')
    doc.text('FILTERS APPLIED', 25, yPos + 5)

    doc.setFontSize(10)
    doc.setFont('helvetica', 'normal')

    // Filter details
    const selectedRoute = routes.find(r => r.id === Number(summaryFilters.routeId))

    const filterText = [
      (summaryFilters.routeId !== "all" && selectedRoute) ? `Route: ${selectedRoute.routeName}` : '',
      summaryFilters.deliveryDate ? `Delivery Date: ${summaryFilters.deliveryDate}` : ''
    ].filter(Boolean).join(' | ') || 'No filters applied'

    doc.text(filterText, 25, yPos + 15)

    yPos += 35

    // Summary Statistics
    doc.setFontSize(14)
    doc.setFont('helvetica', 'bold')
    doc.text('DELIVERY STATISTICS', 25, yPos)
    yPos += 15

    // Stats grid
    const stats = [
      { label: 'Total Items to Release', value: summaryData.totalItems || 0 },
      { label: 'Total Quantity', value: summaryData.totalQty || 0 },
      { label: 'Items Can Fulfill', value: summaryData.itemsCanFulfill || 0 },
      { label: 'Items with Shortage', value: summaryData.itemsWithShortage || 0 }
    ]

    const statCols = 4
    const statColWidth = (pageWidth - 40) / statCols

    stats.forEach((stat, index) => {
      const col = index % statCols
      const row = Math.floor(index / statCols)
      const x = 20 + col * statColWidth
      const y = yPos + row * 20

      // Stat box
      doc.setFillColor(248, 250, 252)
      doc.rect(x, y - 3, statColWidth - 5, 15, 'F')
      doc.setDrawColor(...grayColor)
      doc.rect(x, y - 3, statColWidth - 5, 15, 'S')

      doc.setFontSize(10)
      doc.setFont('helvetica', 'normal')
      doc.text(stat.label, x + 5, y + 4)

      doc.setFont('helvetica', 'bold')
      doc.setFontSize(14)
      doc.text(String(stat.value), x + 5, y + 10)
    })

    yPos += 30

    // Items Table
    if (summaryData.items && summaryData.items.length > 0) {
      doc.setFontSize(14)
      doc.setFont('helvetica', 'bold')
      doc.text('ITEMS TO RELEASE FOR VEHICLE', 25, yPos)
      yPos += 15

      // Table headers
      const headers = ['Item Name', 'Wanted Qty', 'Available Qty', 'Status', 'Assigned Batches']
      const colWidths = [45, 25, 25, 25, 60]
      const colX = [20, 65, 90, 115, 140]

      // Header background
      doc.setFillColor(...primaryColor)
      doc.rect(20, yPos - 2, pageWidth - 40, 12, 'F')

      // Header text
      doc.setTextColor(255, 255, 255)
      doc.setFontSize(8)
      doc.setFont('helvetica', 'bold')
      headers.forEach((header, index) => {
        doc.text(header, colX[index], yPos + 6)
      })

      yPos += 12
      doc.setTextColor(0, 0, 0)

      // Table rows
      summaryData.items.forEach((item: any, index: number) => {
        // Check if we need a new page
        if (yPos > pageHeight - 40) {
          doc.addPage()
          yPos = 30
        }

        // Alternate row colors - highlight shortage items in red
        if (index % 2 === 0) {
          doc.setFillColor(248, 250, 252)
          doc.rect(20, yPos - 2, pageWidth - 40, 12, 'F')
        }
        if (!item.canFulfill) {
          doc.setFillColor(254, 242, 242) // Red background for shortage items
          doc.rect(20, yPos - 2, pageWidth - 40, 12, 'F')
        }

        doc.setFontSize(8)
        doc.setFont('helvetica', 'normal')

        // Item name
        doc.text(item.itemName || 'N/A', colX[0], yPos + 6)

        // Wanted quantity
        doc.setFont('helvetica', 'bold')
        doc.setFontSize(10)
        doc.setTextColor(...primaryColor)
        doc.text(String(item.wantedQty || item.totalQty || 0), colX[1], yPos + 6)
        doc.setTextColor(0, 0, 0)

        // Available quantity
        doc.setFont('helvetica', 'normal')
        doc.setFontSize(8)
        const availableColor: [number, number, number] = item.totalAvailableQty >= item.wantedQty ? [34, 197, 94] : [239, 68, 68] // Green or Red
        doc.setTextColor(...availableColor)
        doc.text(String(item.totalAvailableQty || 0), colX[2], yPos + 6)
        doc.setTextColor(0, 0, 0)

        // Status
        doc.setFont('helvetica', 'bold')
        doc.setFontSize(7)
        if (item.canFulfill) {
          doc.setTextColor(34, 197, 94) // Green
          doc.text('CAN FULFILL', colX[3], yPos + 6)
        } else {
          doc.setTextColor(239, 68, 68) // Red
          doc.text('SHORTAGE', colX[3], yPos + 4)
          doc.text(`-${item.shortageQty}`, colX[3], yPos + 8)
        }
        doc.setTextColor(0, 0, 0)

        // Assigned Batch numbers
        doc.setFont('helvetica', 'normal')
        doc.setFontSize(7)
        if (item.batches && item.batches.length > 0) {
          const batchText = item.batches.map((batch: any) => `${batch.batchNumber}(${batch.availableQty})`).join(', ')
          const splitText = doc.splitTextToSize(batchText, colWidths[4] - 3)
          doc.text(splitText, colX[4], yPos + 6)
        } else {
          doc.setTextColor(...grayColor)
          doc.text('No Batch assigned', colX[4], yPos + 6)
          doc.setTextColor(0, 0, 0)
        }

        yPos += 14
      })
    } else {
      doc.setFontSize(12)
      doc.setFont('helvetica', 'italic')
      doc.setTextColor(...grayColor)
      doc.text('No items found matching the criteria', 25, yPos)
    }

    // // Instructions for Stock Keeper Section
    // yPos += 25

    // // Check if we have enough space for instructions, if not start a new page
    // if (yPos > pageHeight - 100) {
    //   doc.addPage()
    //   yPos = 30
    // }

    // // Instructions Header
    // doc.setFillColor(255, 243, 205) // Yellow background similar to UI
    // doc.rect(20, yPos - 5, pageWidth - 40, 15, 'F')
    // doc.setDrawColor(245, 158, 11) // Yellow border
    // doc.rect(20, yPos - 5, pageWidth - 40, 15, 'S')

    // doc.setFontSize(12)
    // doc.setFont('helvetica', 'bold')
    // doc.setTextColor(146, 64, 14) // Dark yellow/brown color
    // doc.text('INSTRUCTIONS FOR STOCK KEEPER', 25, yPos + 5)

    // yPos += 25
    // doc.setTextColor(0, 0, 0)

    // // Instructions List
    // const instructions = [
    //   'Check the wanted quantity for each item as listed above',
    //   'Release items ONLY from the assigned Batch numbers shown in the table',
    //   'For items with "Shortage" status, release only the available quantity',
    //   'Items marked as "Can Fulfill" should be released in full quantity',
    //   'Verify all items against this list before releasing to driver',
    //   'Report any discrepancies immediately to the warehouse supervisor'
    // ]

    // doc.setFontSize(10)
    // doc.setFont('helvetica', 'normal')

    // instructions.forEach((instruction, index) => {
    //   // Check if we need a new page
    //   if (yPos > pageHeight - 30) {
    //     doc.addPage()
    //     yPos = 30
    //   }

    //   // Number and instruction
    //   doc.setFont('helvetica', 'bold')
    //   doc.text(`${index + 1}.`, 25, yPos)

    //   doc.setFont('helvetica', 'normal')
    //   // Split long instructions into multiple lines if needed
    //   const maxWidth = pageWidth - 50
    //   const lines = doc.splitTextToSize(instruction, maxWidth)

    //   lines.forEach((line: string, lineIndex: number) => {
    //     doc.text(line, 35, yPos + (lineIndex * 5))
    //   })

    //   yPos += Math.max(lines.length * 5, 8) + 2
    // })

    // yPos += 10

    // Footer
    const footerY = pageHeight - 20
    doc.setDrawColor(...grayColor)
    doc.line(20, footerY, pageWidth - 20, footerY)

    doc.setFontSize(8)
    doc.setFont('helvetica', 'normal')
    doc.setTextColor(...grayColor)
    doc.text(`Generated on: ${format(new Date(), 'dd/MM/yyyy HH:mm:ss')}`, 25, footerY + 10)

    // Save the PDF
    const fileName = `StockRelease_${summaryData.routeName || 'AllRoutes'}_${summaryData.deliveryDate || format(new Date(), 'yyyyMMdd')}.pdf`
    doc.save(fileName)
  }
  // View Details dialog state (must be inside component)
  const [viewDialogOpen, setViewDialogOpen] = useState(false)
  const [selectedOrder, setSelectedOrder] = useState<any | null>(null)
  const handleViewDetails = (order: any) => {
    setSelectedOrder(order)
    setViewDialogOpen(true)

    // Initialize quantities for In Transit orders
    if (order?.status === "In Transit") {
      initializeItemQuantities(order)
      setFinalizeError("")
    }

    // Clear confirm state for all orders
    setConfirmError("")
  }

  // Cancel Delivery Order state
  const [cancelDialogOpen, setCancelDialogOpen] = useState(false)
  const [cancelReason, setCancelReason] = useState("")
  const [cancelReasonError, setCancelReasonError] = useState("")
  const [cancelLoading, setCancelLoading] = useState(false)

  const handleCancelOrder = async () => {
    if (!selectedOrder?.id) return
    if (!cancelReason.trim()) {
      setCancelReasonError("Cancellation reason is required")
      return
    }
    setCancelLoading(true)
    setCancelReasonError("")
    try {
      await deliveryOrdersApi.cancel(selectedOrder.id, { cancelReason: cancelReason.trim() })
      await fetchDeliveryOrders()
      setCancelDialogOpen(false)
      setViewDialogOpen(false)
      setCancelReason("")
      toastr.success(`Delivery Order ${selectedOrder.doNumber} and related Sales Order cancelled successfully`)
    } catch (err: any) {
      const msg = err?.error || err?.message || "Failed to cancel delivery order"
      setCancelReasonError(msg)
      toastr.error(msg)
    } finally {
      setCancelLoading(false)
    }
  }

  // Edit dialog state
  const [editDialogOpen, setEditDialogOpen] = useState(false)
  const [editOrder, setEditOrder] = useState<any | null>(null)
  // Edit form fields
  const [editSalesOrder, setEditSalesOrder] = useState("")
  const [editScheduledDate, setEditScheduledDate] = useState("")
  const [editDeliveryAddress, setEditDeliveryAddress] = useState("")
  const [editDriver, setEditDriver] = useState("")
  const [editVehicle, setEditVehicle] = useState("")
  const [editRoute, setEditRoute] = useState("")
  const [editItems, setEditItems] = useState<any[]>([])
  const [editItemBatches, setEditItemBatches] = useState<{ [key: string]: string }>({}) // Track selected batch for each item
  const [editItemStores, setEditItemStores] = useState<{ [key: string]: string }>({}) // Track selected store for each item
  const [editItemStocks, setEditItemStocks] = useState<{ [key: string]: any[] }>({}) // Track stock data for each item
  const [editLoading, setEditLoading] = useState(false)
  const [editError, setEditError] = useState("")

  // Finalization state for In Transit orders
  const [finalizeLoading, setFinalizeLoading] = useState(false)
  const [finalizeError, setFinalizeError] = useState("")
  const [itemQuantities, setItemQuantities] = useState<{
    [key: string]: {
      acceptedQty: number
      rejectedQty: number
      damagedQty: number
      weightDiffQty: number
    }
  }>({})

  // Confirm delivery state
  const [confirmLoading, setConfirmLoading] = useState(false)
  const [confirmError, setConfirmError] = useState("")
  const [approveLoading, setApproveLoading] = useState(false)

  // Initialize item quantities when viewing an In Transit order
  const initializeItemQuantities = (order: any) => {
    if (order?.status === "In Transit" && order?.DeliveryOrderItems) {
      const quantities: { [key: string]: any } = {}
      order.DeliveryOrderItems.forEach((item: any) => {
        quantities[item.id] = {
          acceptedQty: item.acceptedQty || item.qty || 0, // Default to full quantity as accepted
          rejectedQty: item.rejectedQty || 0,
          damagedQty: item.damagedQty || 0,
          weightDiffQty: item.weightDiffQty || 0
        }
      })
      setItemQuantities(quantities)
    }
  }

  // Update item quantity
  const updateItemQuantity = (itemId: string, field: string, value: number) => {
    setItemQuantities(prev => ({
      ...prev,
      [itemId]: {
        ...prev[itemId],
        [field]: Math.max(0, value) // Ensure non-negative values
      }
    }))
  }

  // Validate all quantities before finalization
  const validateQuantities = () => {
    if (!selectedOrder?.DeliveryOrderItems) return false

    for (const item of selectedOrder.DeliveryOrderItems) {
      const quantities = itemQuantities[item.id] || {}
      const total = (quantities.acceptedQty || 0) + (quantities.rejectedQty || 0) +
        (quantities.damagedQty || 0) + (quantities.weightDiffQty || 0)

      if (total !== item.qty) {
        setFinalizeError(`Item "${item.itemName || item.Item?.name}" quantities don't match original quantity (${total} vs ${item.qty})`)
        return false
      }
    }

    return true
  }

  // Auto-fill all items as accepted (quick fill)
  const handleQuickFillAccepted = () => {
    if (!selectedOrder?.DeliveryOrderItems) return

    const newQuantities: { [key: string]: any } = {}
    selectedOrder.DeliveryOrderItems.forEach((item: any) => {
      newQuantities[item.id] = {
        acceptedQty: item.qty,
        rejectedQty: 0,
        damagedQty: 0,
        weightDiffQty: 0
      }
    })
    setItemQuantities(newQuantities)
    setFinalizeError("")
  }

  // Open edit dialog and prefill fields
  const handleEditOrder = async (order: any) => {
    setEditOrder(order)
    setEditSalesOrder(order.SalesOrder?.id ? String(order.SalesOrder.id) : "")
    setEditScheduledDate(order.orderDate ? order.orderDate.slice(0, 10) : "")
    setEditDeliveryAddress(order.deliveryAddress || "")
    setEditDriver(order.driverId ? String(order.driverId) : "")
    setEditVehicle(order.vehicleId ? String(order.vehicleId) : "")
    setEditRoute(order.routeId ? String(order.routeId) : "")
    setEditItems(order.DeliveryOrderItems ? [...order.DeliveryOrderItems] : [])

    // Ensure stores are available
    let availableStores = stores
    if (!availableStores || availableStores.length === 0) {
      try {
        const fetchedStores = await storesApi.getAll<Store>()
        availableStores = fetchedStores || []
        setStores(availableStores)
      } catch (err) {
        console.error("Failed to fetch stores in handleEditOrder:", err)
        availableStores = []
      }
    }

    // Fetch stock data for each item
    const stockData: { [key: string]: any[] } = {}
    if (order.DeliveryOrderItems) {
      await Promise.all(
        order.DeliveryOrderItems.map(async (item: any) => {
          try {
            const stocks = await stockApi.getByItem(item.itemId)
            stockData[item.id] = stocks || []
          } catch (error) {
            console.error(`Failed to fetch stock for item ${item.itemId}:`, error)
            stockData[item.id] = []
          }
        })
      )
    }
    setEditItemStocks(stockData)

    // Initialize batch selections for each item
    const batchSelections: { [key: string]: string } = {}
    if (order.DeliveryOrderItems) {
      order.DeliveryOrderItems.forEach((item: any) => {
        // Default to first available batch if exists
        if (item.batchAvailability?.batches && item.batchAvailability.batches.length > 0) {
          batchSelections[item.id] = String(item.batchAvailability.batches[0].batchId)
        }
      })
    }
    setEditItemBatches(batchSelections)

    // Initialize store selections for each item based on stock availability
    const storeSelections: { [key: string]: string } = {}
    if (order.DeliveryOrderItems) {
      order.DeliveryOrderItems.forEach((item: any) => {
        // Use existing storeId if assigned and valid
        if (item.storeId && availableStores.some(s => s.id === Number(item.storeId))) {
          storeSelections[item.id] = String(item.storeId)
        } else {
          // Find first store with sufficient stock that exists in stores
          const itemStocks = stockData[item.id] || []
          const storeWithStock = itemStocks.find((stock: any) =>
            Number(stock.availableQty) >= Number(item.qty) && availableStores.some(s => s.id === Number(stock.storeId))
          )

          if (storeWithStock) {
            storeSelections[item.id] = String(storeWithStock.storeId)
          } else if (availableStores.length > 0) {
            // Default to first available store if no store has sufficient stock
            storeSelections[item.id] = String(availableStores[0].id)
          } else {
            storeSelections[item.id] = ""
          }
        }
      })
    }
    setEditItemStores(storeSelections)

    handleDialogOpen(true)
    setEditDialogOpen(true)
    setEditError("")
  }
  // Save changes handler
  const handleSaveEdit = async () => {
    if (!editOrder) return
    setEditLoading(true)
    setEditError("")
    try {
      // Validate required fields
      if (!editSalesOrder || !editScheduledDate || !editDeliveryAddress) {
        setEditError("Please fill all required fields.")
        setEditLoading(false)
        return
      }
      // Prepare payload
      const payload = {
        salesOrderId: Number(editSalesOrder),
        orderDate: editScheduledDate,
        deliveryAddress: editDeliveryAddress,
        driverId: editDriver ? Number(editDriver) : null,
        vehicleId: editVehicle ? Number(editVehicle) : null,
        routeId: editRoute ? Number(editRoute) : null,
        items: editItems.map(item => {
          const selectedStoreVal = editItemStores[item.id]
          const storeIdNum = selectedStoreVal ? Number(selectedStoreVal) : null
          const isValidStore = storeIdNum && stores.some(s => s.id === storeIdNum)

          return {
            id: item.id,
            itemId: item.itemId,
            qty: item.qty,
            freeQty: Number(item.freeQty !== undefined ? item.freeQty : (item.freeIssueQty || 0)),
            itemName: item.itemName,
            batchId: editItemBatches[item.id] ? Number(editItemBatches[item.id]) : null, // Include selected batch
            storeId: isValidStore ? storeIdNum : (stores.length > 0 ? stores[0].id : null), // Include valid selected store
          }
        }),
      }
      await deliveryOrdersApi.update(editOrder.id, payload)
      setEditDialogOpen(false)
      // Reload delivery orders
      await fetchDeliveryOrders()
      toastr.success("Delivery order updated successfully")
    } catch (err: any) {
      setEditError(err.message || "Failed to update delivery order")
    } finally {
      setEditLoading(false)
    }
  }
  const [searchTerm, setSearchTerm] = useState("")

  // Delete order handler
  const handleDelete = async (orderId: number) => {
    const orderToDelete = deliveryOrders.find(o => o.id === orderId)
    const orderNumber = orderToDelete?.doNumber || `Order #${orderId}`

    setLoading(true)
    setError("")

    try {
      await toastr.promise(
        deliveryOrdersApi.remove(orderId),
        {
          loading: `Deleting ${orderNumber}...`,
          success: `${orderNumber} deleted successfully!`,
          error: `Failed to delete ${orderNumber}`
        }
      )

      // Reload orders after deletion
      fetchDeliveryOrders()
    } catch (err: any) {
      setError(err.message || "Failed to delete order")
    } finally {
      setLoading(false)
    }
  }


  // Load dropdown data on component mount
  useEffect(() => {
    Promise.all([
      // salesOrdersApi.getAll(),
      driversApi.getAll(),
      vehiclesApi.getAll(),
      routesApi.getAll(),
      customersApi.getAll(),
      storesApi.getAll<Store>(),
    ])
      .then(([dr, ve, ro, cu, st]) => {
        // setSalesOrders(so)
        setDrivers(dr)
        setVehicles(ve)
        setRoutes(ro)
        setCustomers(Array.isArray(cu) ? (cu as any) : [])
        setStores(st || [])
      })
      .catch((err) => console.error("Failed to load dropdown data:", err.message))
  }, [])

  // Real data for dialog dropdowns
  const [salesOrders, setSalesOrders] = useState<any[]>([])
  const [drivers, setDrivers] = useState<any[]>([])
  const [vehicles, setVehicles] = useState<any[]>([])
  const [routes, setRoutes] = useState<any[]>([])
  const [customers, setCustomers] = useState<Customer[]>([])
  const [stores, setStores] = useState<Store[]>([])
  const [dialogLoading, setDialogLoading] = useState(false)
  const [dialogError, setDialogError] = useState("")

  // Auto-fill driver/vehicle when route changes in edit dialog
  useEffect(() => {
    if (!editDialogOpen) return;
    if (!editRoute) return;
    const selectedRoute = routes.find(r => String(r.id) === editRoute);
    if (selectedRoute) {
      // Only auto-fill if route has driver/vehicle and not already set by user
      if (selectedRoute.driver && selectedRoute.driver.id) {
        setEditDriver(String(selectedRoute.driver.id));
      }
      if (selectedRoute.vehicle && selectedRoute.vehicle.id) {
        setEditVehicle(String(selectedRoute.vehicle.id));
      }
    }
  }, [editRoute, editDialogOpen, routes]);

  // Dialog form state
  const [selectedSalesOrder, setSelectedSalesOrder] = useState("")
  const [scheduledDate, setScheduledDate] = useState("")
  const [deliveryAddress, setDeliveryAddress] = useState("")
  const [selectedDriver, setSelectedDriver] = useState("")
  const [selectedVehicle, setSelectedVehicle] = useState("")
  const [selectedRoute, setSelectedRoute] = useState("")

  // Load dropdown data when dialog opens
  const handleDialogOpen = (open: boolean) => {
    if (open) {
      setDialogLoading(true)
      setDialogError("")
      Promise.all([
        // salesOrdersApi.getAll(),
        driversApi.getAll(),
        vehiclesApi.getAll(),
        routesApi.getAll(),
        storesApi.getAll<Store>()
      ])
        .then(([dr, ve, ro, st]) => {
          // setSalesOrders(so)
          setDrivers(dr)
          setVehicles(ve)
          setRoutes(ro)
          setStores(st)
        })
        .catch((err) => setDialogError(err.message || "Failed to load form data"))
        .finally(() => setDialogLoading(false))
    }
  }
  const ALL_CUSTOMERS = "__all__"
  const ALL_STATUS = "__all__"
  const ALL_DRIVERS = "__all__"
  const ALL_ROUTES = "__all__"
  const [customerFilter, setCustomerFilter] = useState(ALL_CUSTOMERS)
  const [statusFilter, setStatusFilter] = useState(ALL_STATUS)
  const [driverFilter, setDriverFilter] = useState(ALL_DRIVERS)
  const [routeFilter, setRouteFilter] = useState(ALL_ROUTES)
  const [dateFilter, setDateFilter] = useState("")

  // Pagination state
  const [currentPage, setCurrentPage] = useState(1)
  const [pageSize, setPageSize] = useState(10)

  const fetchDeliveryOrders = async () => {
    setLoading(true)
    try {
      const response = await deliveryOrdersApi.getAll({
        page: currentPage,
        limit: pageSize,
        search: searchTerm,
        status: statusFilter === ALL_STATUS ? undefined : statusFilter,
        customerId: customerFilter === ALL_CUSTOMERS ? undefined : customerFilter,
        driverId: driverFilter === ALL_DRIVERS ? undefined : driverFilter,
        routeId: routeFilter === ALL_ROUTES ? undefined : routeFilter,
        date: dateFilter || undefined,
      })
      setDeliveryOrders(response.data)
      setTotalOrders(response.pagination.total)
      setTotalPages(response.pagination.totalPages)
      setSummary(response.summary)

      // Cache any orders matching selectedApprovedIds
      if (response.data && Array.isArray(response.data)) {
        setSelectedOrdersMap(prev => {
          const next = { ...prev };
          response.data.forEach((order: any) => {
            if (selectedApprovedIds?.includes(order.id)) {
              next[order.id] = order;
            }
          });
          return next;
        });
      }
    } catch (err: any) {
      setError(err.message || "Failed to load delivery orders")
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    fetchDeliveryOrders()
  }, [currentPage, pageSize, searchTerm, customerFilter, statusFilter, driverFilter, routeFilter, dateFilter])

  // Check for "view" query param on mount to open view dialog
  useEffect(() => {
    const queryParams = new URLSearchParams(window.location.search)
    const viewId = queryParams.get("view")
    if (viewId) {
      const loadAndOpen = async () => {
        try {
          const order = await deliveryOrdersApi.getById(viewId)
          handleViewDetails(order)
        } catch (err) {
          console.error("Failed to load Delivery Order from query param viewId:", viewId, err)
        }
      }
      loadAndOpen()
    }
  }, [])

  // Update driver and vehicle when route changes in summary filters
  useEffect(() => {
    if (!summaryFilters.routeId) {
      setSummaryFilters(prev => ({
        ...prev,
        drivername: "",
        vehiclename: ""
      }))
    } else {
      const selectedRoute = routes.find(r => String(r.id) === summaryFilters.routeId)
      if (selectedRoute) {
        setSummaryFilters(prev => ({
          ...prev,
          drivername: selectedRoute.driver?.name || "",
          vehiclename: selectedRoute.vehicle?.vehicleNumber || ""
        }))
      }
    }
  }, [summaryFilters.routeId, routes])

  // Reset to first page when filters change
  useEffect(() => {
    setCurrentPage(1)
  }, [searchTerm, customerFilter, statusFilter, driverFilter, routeFilter, dateFilter])

  // Pagination handlers
  const handlePageChange = (page: number) => {
    if (page >= 1 && page <= totalPages) {
      setCurrentPage(page)
    }
  }

  const handlePageSizeChange = (newPageSize: number) => {
    setPageSize(newPageSize)
    setCurrentPage(1)
  }

  // ── Export filtered delivery orders to Excel ─────────────────────────────
  const exportDeliveryOrdersExcel = async () => {
    try {
      setExporting(true)
      // Fetch all filtered rows (no pagination — large limit)
      const result = await deliveryOrdersApi.getAll({
        limit: 500,
        search: searchTerm || undefined,
        status: statusFilter === ALL_STATUS ? undefined : statusFilter,
        customerId: customerFilter === ALL_CUSTOMERS ? undefined : customerFilter,
        driverId: driverFilter === ALL_DRIVERS ? undefined : driverFilter,
        routeId: routeFilter === ALL_ROUTES ? undefined : routeFilter,
        date: dateFilter || undefined,
      })
      const orders = result.data

      const now = new Date()
      const dateStr = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}`

      const wb = XLSX.utils.book_new()

      // ── Sheet 1: Delivery Orders Summary ──────────────────────────────────
      const summaryHeader = [
        "Delivery No.",
        "SO Order No.",
        "Order Date",
        "Customer",
        "Type",
        "Dispatch Date",
        "Delivery Date",
        "Vehicle",
        "Driver",
        "Route",
        "Status",
      ]
      const summaryRows: any[][] = [summaryHeader]
      orders.forEach((o: any) => {
        summaryRows.push([
          o.doNumber || "",
          o.SalesOrder?.orderNumber || "",
          o.orderDate ? format(new Date(o.orderDate), "yyyy-MM-dd") : "",
          o.SalesOrder?.Customer?.name || "",
          o.SalesOrder?.isDelivery ? "Delivery" : "Pickup",
          o.SalesOrder?.dispatchDate ? format(new Date(o.SalesOrder.dispatchDate), "yyyy-MM-dd") : "",
          o.deliveryDate ? format(new Date(o.deliveryDate), "yyyy-MM-dd") : "",
          o.Vehicle?.vehicleNumber || "Not assigned",
          o.Driver?.name || "Not assigned",
          o.Route?.routeName || "Not assigned",
          o.status || "",
        ])
      })
      const wsSummary = XLSX.utils.aoa_to_sheet(summaryRows)
      wsSummary["!cols"] = [
        { wch: 18 }, { wch: 18 }, { wch: 13 }, { wch: 30 }, { wch: 10 },
        { wch: 13 }, { wch: 13 }, { wch: 15 }, { wch: 20 }, { wch: 20 },
        { wch: 15 }
      ]
      XLSX.utils.book_append_sheet(wb, wsSummary, "Deliveries Summary")

      // ── Sheet 2: Delivery Order Items ────────────────────────────────────
      const itemHeader = [
        "Delivery No.",
        "SO Order No.",
        "Customer",
        "DO Status",
        "Item Name",
        "Item Code",
        "Qty",
        "Unit",
        "Accepted Qty",
        "Batch",
        "Store",
      ]
      const itemRows: any[][] = [itemHeader]
      orders.forEach((o: any) => {
        if (o.DeliveryOrderItems && o.DeliveryOrderItems.length > 0) {
          o.DeliveryOrderItems.forEach((item: any) => {
            const releaseStoreName = item.ReleaseStore?.name ||
              stores.find(s => s.id === item.storeId)?.name ||
              (item.storeId ? `Store ID ${item.storeId}` : "Not assigned")

            itemRows.push([
              o.doNumber || "",
              o.SalesOrder?.orderNumber || "",
              o.SalesOrder?.Customer?.name || "",
              o.status || "",
              item.Item?.name || item.itemName || "",
              item.Item?.barcode || item.Item?.sku || "-",
              Number(item.qty ?? 0),
              item.Item?.unit || "",
              o.status === "Finalized" || o.status === "Delivered" ? Number(item.acceptedQty ?? 0) : "",
              item.Batch?.batchNumber || "No Batch assigned",
              releaseStoreName,
            ])
          })
        } else {
          itemRows.push([
            o.doNumber || "",
            o.SalesOrder?.orderNumber || "",
            o.SalesOrder?.Customer?.name || "",
            o.status || "",
            "", "", "", "", "", "", ""
          ])
        }
      })
      const wsItems = XLSX.utils.aoa_to_sheet(itemRows)
      wsItems["!cols"] = [
        { wch: 18 }, { wch: 18 }, { wch: 30 }, { wch: 15 },
        { wch: 30 }, { wch: 15 }, { wch: 8 }, { wch: 8 },
        { wch: 13 }, { wch: 20 }, { wch: 20 }
      ]
      XLSX.utils.book_append_sheet(wb, wsItems, "Delivery Items")

      const activeFilters = [
        statusFilter !== ALL_STATUS ? statusFilter : null,
        customerFilter !== ALL_CUSTOMERS ? "Customer" : null,
        driverFilter !== ALL_DRIVERS ? "Driver" : null,
        routeFilter !== ALL_ROUTES ? "Route" : null,
        dateFilter ? "Date" : null,
      ].filter(Boolean).join("_")

      XLSX.writeFile(wb, `DeliveryOrders_${activeFilters ? activeFilters + "_" : ""}${dateStr}.xlsx`)
    } catch (err: any) {
      console.error("Export failed:", err)
      toastr.error("Export failed: " + (err.message || "Unknown error"))
    } finally {
      setExporting(false)
    }
  }

  const getStatusBadge = (status: string) => {
    const base = "px-1.5 py-0 h-5 text-[10px] font-medium"
    switch (status) {
      case "Pending":
        return (
          <Badge variant="secondary" className={cn(base, "bg-gray-100 text-gray-700")}>
            Pending
          </Badge>
        )
      case "Approved":
        return (
          <Badge variant="secondary" className={cn(base, "bg-green-100 text-green-800")}>
            Approved
          </Badge>
        )
      case "Dispatched":
        return (
          <Badge variant="secondary" className={cn(base, "bg-indigo-100 text-indigo-800")}>
            Dispatched
          </Badge>
        )
      case "Scheduled":
        return (
          <Badge variant="secondary" className={cn(base, "bg-blue-100 text-blue-800")}>
            Scheduled
          </Badge>
        )
      case "In Transit":
        return (
          <Badge variant="secondary" className={cn(base, "bg-yellow-100 text-yellow-800")}>
            In Transit
          </Badge>
        )
      case "Finalized":
        return (
          <Badge variant="secondary" className={cn(base, "bg-purple-100 text-purple-800")}>
            Finalized
          </Badge>
        )
      case "Delivered":
        return (
          <Badge variant="default" className={cn(base, "bg-green-600 text-white")}>
            Delivered
          </Badge>
        )
      case "Failed":
        return <Badge variant="destructive" className={base}>Failed</Badge>
      case "Cancelled":
        return <Badge variant="destructive" className={base}>Cancelled</Badge>
      default:
        return <Badge variant="outline" className={base}>{status}</Badge>
    }
  }

  const getStatusIcon = (status: string) => {
    switch (status) {
      case "Pending":
        return <CircleDot className="h-3.5 w-3.5 text-gray-500" />
      case "Approved":
        return <CheckCircle className="h-3.5 w-3.5 text-green-500" />
      case "Dispatched":
        return <Send className="h-3.5 w-3.5 text-indigo-500" />
      case "Scheduled":
        return <Clock className="h-3.5 w-3.5 text-blue-500" />
      case "In Transit":
        return <Truck className="h-3.5 w-3.5 text-yellow-500" />
      case "Finalized":
        return <CheckCircle2 className="h-3.5 w-3.5 text-purple-500" />
      case "Delivered":
        return <Package className="h-3.5 w-3.5 text-green-600" />
      case "Failed":
        return <AlertTriangle className="h-3.5 w-3.5 text-red-500" />
      case "Cancelled":
        return <XCircle className="h-3.5 w-3.5 text-red-500" />
      default:
        return <HourglassIcon className="h-3.5 w-3.5 text-gray-400" />
    }
  }

  // Results Summary Component
  const ResultsSummary = () => {
    const startIndex = (currentPage - 1) * pageSize + 1
    const endIndex = Math.min(currentPage * pageSize, totalOrders)

    return (
      <div className="flex items-center justify-between text-[11px] text-muted-foreground px-3 py-1.5 border-t bg-slate-50/40">
        <span>
          Showing {totalOrders > 0 ? startIndex : 0}-{endIndex} of {totalOrders} orders
        </span>
        {(searchTerm || customerFilter !== ALL_CUSTOMERS || statusFilter !== ALL_STATUS || driverFilter !== ALL_DRIVERS || routeFilter !== ALL_ROUTES || dateFilter) && (
          <span className="flex items-center text-blue-600 font-medium">
            <Search className="mr-1 h-3 w-3" />
            Filters active
          </span>
        )}
      </div>
    )
  }

  // Pagination Component
  const PaginationControls = () => {
    if (totalPages <= 1) return null

    const getVisiblePages = () => {
      const delta = 2
      const range = []
      const rangeWithDots = []

      for (let i = Math.max(2, currentPage - delta); i <= Math.min(totalPages - 1, currentPage + delta); i++) {
        range.push(i)
      }

      if (currentPage - delta > 2) {
        rangeWithDots.push(1, '...')
      } else {
        rangeWithDots.push(1)
      }

      rangeWithDots.push(...range)

      if (currentPage + delta < totalPages - 1) {
        rangeWithDots.push('...', totalPages)
      } else {
        rangeWithDots.push(totalPages)
      }

      return rangeWithDots
    }

    return (
      <div className="flex items-center justify-between px-3 py-2 border-t text-xs">
        <div className="flex items-center gap-1.5">
          <span className="text-[11px] text-muted-foreground">Show</span>
          <Select value={pageSize.toString()} onValueChange={(value) => handlePageSizeChange(Number(value))}>
            <SelectTrigger className="w-16 h-7 text-xs">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem className="text-xs" value="5">5</SelectItem>
              <SelectItem className="text-xs" value="10">10</SelectItem>
              <SelectItem className="text-xs" value="25">25</SelectItem>
              <SelectItem className="text-xs" value="50">50</SelectItem>
              <SelectItem className="text-xs" value="100">100</SelectItem>
            </SelectContent>
          </Select>
          <span className="text-[11px] text-muted-foreground">entries</span>
        </div>

        <div className="flex items-center gap-1">
          <Button
            variant="outline"
            size="sm"
            onClick={() => handlePageChange(1)}
            disabled={currentPage === 1}
            className="h-7 w-7 p-0 text-xs"
          >
            {'<<'}
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={() => handlePageChange(currentPage - 1)}
            disabled={currentPage === 1}
            className="h-7 w-7 p-0 text-xs"
          >
            {'<'}
          </Button>

          {getVisiblePages().map((page, index) => (
            <Button
              key={index}
              variant={page === currentPage ? "default" : "outline"}
              size="sm"
              onClick={() => typeof page === 'number' && handlePageChange(page)}
              disabled={typeof page !== 'number'}
              className="h-7 min-w-7 px-1.5 text-xs"
            >
              {page}
            </Button>
          ))}

          <Button
            variant="outline"
            size="sm"
            onClick={() => handlePageChange(currentPage + 1)}
            disabled={currentPage === totalPages}
            className="h-7 w-7 p-0 text-xs"
          >
            {'>'}
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={() => handlePageChange(totalPages)}
            disabled={currentPage === totalPages}
            className="h-7 w-7 p-0 text-xs"
          >
            {'>>'}
          </Button>
        </div>
      </div>
    )
  }

  const clearFilters = () => {
    setSearchTerm("")
    setCustomerFilter(ALL_CUSTOMERS)
    setStatusFilter(ALL_STATUS)
    setDriverFilter(ALL_DRIVERS)
    setRouteFilter(ALL_ROUTES)
    setDateFilter("")
    setCurrentPage(1)
  }

  return (
    <ERPLayout>
      <div className="space-y-2.5">

        {/* Summary Dialog for selected approved orders */}
        <Dialog open={showApprovedSummaryDialog} onOpenChange={setShowApprovedSummaryDialog}>
          <DialogContent className="max-w-4xl max-h-[90vh] overflow-y-auto p-3.5 gap-2">
            <DialogHeader className="pb-1.5 border-b space-y-0">
              <DialogTitle className="text-base font-bold tracking-tight">Summary of Selected Delivery Orders</DialogTitle>
            </DialogHeader>
            <div className="space-y-2.5 text-xs">
              {/* Summary Header */}
              <div className="bg-blue-50/80 px-3 py-2 rounded-md border border-blue-200/80 flex flex-col md:flex-row md:items-center md:justify-between gap-2">
                <div>
                  <div className="text-xs font-bold text-blue-900">
                    Selected Orders: <span className="font-mono">{selectedApprovedIds.length}</span>
                  </div>
                  <div className="text-[11px] text-slate-600 flex flex-wrap gap-x-2 mt-0.5 tabular-nums">
                    <span>Items: <b className="text-slate-900">{summarizedItems.length}</b></span>
                    <span>•</span>
                    <span>Billed: <b className="text-slate-900">{summarizedItems.reduce((sum: number, item: any) => sum + Number(item.totalQty || 0), 0)}</b></span>
                    <span>•</span>
                    <span>Free: <b className="text-purple-700">{summarizedItems.reduce((sum: number, item: any) => sum + Number(item.freeQty || 0), 0)}</b></span>
                    <span>•</span>
                    <span>Total: <b className="text-blue-700">{summarizedItems.reduce((sum: number, item: any) => sum + Number(item.totalQty || 0) + Number(item.freeQty || 0), 0)}</b></span>
                  </div>
                </div>
                <div className="flex gap-1.5">
                  <Button
                    size="sm"
                    className="h-7 px-2.5 text-xs"
                    onClick={handleCreateSummary}
                    disabled={
                      creatingSummary ||
                      !!createdSummaryCode ||
                      (getSelectedOrders().length > 0 && getSelectedOrders().every((o: any) => o.status === "Pending"))
                    }
                    title={getSelectedOrders().length > 0 && getSelectedOrders().every((o: any) => o.status === "Pending") ? "Cannot create summary for Pending orders" : ""}
                  >
                    {creatingSummary ? "Creating..." : createdSummaryCode ? "Summary Created" : "Create Summary"}
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-7 px-2.5 text-xs"
                    onClick={handlePrintSummaryPDF}
                    disabled={summarizedItems.length === 0}
                  >
                    Print Summary
                  </Button>
                  <Button size="sm" variant="ghost" className="h-7 px-2 text-xs" onClick={() => setShowApprovedSummaryDialog(false)}>Close</Button>
                </div>
              </div>

              {/* Items Table */}
              <div className="border rounded-md overflow-hidden">
                <div className="max-h-[300px] overflow-y-auto">
                  <Table className="text-[11px]">
                    <TableHeader className="sticky top-0 z-10 bg-slate-100">
                      <TableRow className="h-7 hover:bg-slate-100">
                        <TableHead className="py-1 px-2 h-7 w-10">#</TableHead>
                        <TableHead className="py-1 px-2 h-7">Item Name</TableHead>
                        <TableHead className="py-1 px-2 h-7 text-right">Billed Qty</TableHead>
                        <TableHead className="py-1 px-2 h-7 text-right">Free Qty</TableHead>
                        <TableHead className="py-1 px-2 h-7 text-right">Total Qty</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {summarizedItems.length === 0 ? (
                        <TableRow>
                          <TableCell colSpan={5} className="text-center text-muted-foreground py-5 text-xs">No items found in selected orders.</TableCell>
                        </TableRow>
                      ) : (
                        summarizedItems.map((item: any, idx: number) => (
                          <TableRow key={idx} className="hover:bg-slate-50/80">
                            <TableCell className="py-1 px-2 text-muted-foreground tabular-nums">{idx + 1}</TableCell>
                            <TableCell className="py-1 px-2 font-medium text-slate-900">{item.itemName}</TableCell>
                            <TableCell className="py-1 px-2 text-right font-semibold text-blue-700 tabular-nums">{item.totalQty}</TableCell>
                            <TableCell className="py-1 px-2 text-right font-semibold text-purple-700 tabular-nums">{item.freeQty > 0 ? `+${item.freeQty}` : '0'}</TableCell>
                            <TableCell className="py-1 px-2 text-right font-bold text-slate-900 tabular-nums">{Number(item.totalQty || 0) + Number(item.freeQty || 0)}</TableCell>
                          </TableRow>
                        ))
                      )}
                    </TableBody>
                  </Table>
                </div>
              </div>

              {/* Success Message */}
              {createdSummaryCode && (
                <div className="px-3 py-2 bg-green-50 border border-green-200 rounded-md flex flex-col md:flex-row md:items-center md:justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs">
                    <span className="font-bold text-green-700">Summary Created!</span>
                    <span>Code: <span className="font-mono font-semibold text-sm text-green-900">{createdSummaryCode}</span></span>
                  </div>
                  <Button size="sm" className="h-7 px-2.5 text-xs" onClick={handlePrintSummaryPDF}>Print</Button>
                </div>
              )}
            </div>
          </DialogContent>
        </Dialog>

        {/* Page Header */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h1 className="text-xl font-bold leading-tight">Delivery Orders</h1>
            <p className="text-xs text-muted-foreground">Manage and track product deliveries to customers</p>
          </div>

          <div className="flex items-center gap-1.5">
            <Dialog open={summaryDialogOpen} onOpenChange={handleSummaryDialogChange}>
              <DialogTrigger asChild>
                {/* Trigger hidden / opened programmatically */}
              </DialogTrigger>
              <DialogContent className="max-w-5xl max-h-[90vh] overflow-y-auto p-3.5 gap-2">
                <DialogHeader className="pb-1.5 border-b space-y-0">
                  <DialogTitle className="text-base font-bold tracking-tight">Stock Release Summary for Vehicle</DialogTitle>
                </DialogHeader>
                <div className="space-y-2.5 text-xs">
                  {/* Summary Filters */}
                  <div className="grid grid-cols-2 md:grid-cols-4 gap-2 p-2.5 bg-slate-50 border border-slate-200/80 rounded-md">
                    <div>
                      <Label htmlFor="summaryDate" className="text-[11px] text-slate-600">Delivery Date *</Label>
                      <Input
                        id="summaryDate"
                        type="date"
                        value={summaryFilters.deliveryDate}
                        onChange={(e) => setSummaryFilters(prev => ({ ...prev, deliveryDate: e.target.value }))}
                        className="h-7 text-xs mt-0.5 bg-white w-full"
                      />
                    </div>
                    <div>
                      <Label htmlFor="summaryRoute" className="text-[11px] text-slate-600">Route *</Label>
                      <Select
                        value={summaryFilters.routeId}
                        onValueChange={(value) => setSummaryFilters(prev => ({ ...prev, routeId: value }))}
                      >
                        <SelectTrigger className="h-7 text-xs mt-0.5 bg-white">
                          <SelectValue placeholder="Select route" />
                        </SelectTrigger>
                        <SelectContent>
                          {routes.map((route) => (
                            <SelectItem className="text-xs" key={route.id} value={String(route.id)}>
                              {route.routeName || route.name}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                    <div>
                      <div className="text-[10px] uppercase tracking-wide text-muted-foreground">Driver</div>
                      <div className="text-xs font-medium mt-1">{summaryFilters.drivername ? summaryFilters.drivername : <span className="text-muted-foreground">Not assigned</span>}</div>
                    </div>
                    <div>
                      <div className="text-[10px] uppercase tracking-wide text-muted-foreground">Vehicle</div>
                      <div className="text-xs font-medium mt-1">{summaryFilters.vehiclename ? summaryFilters.vehiclename : <span className="text-muted-foreground">Not assigned</span>}</div>
                    </div>
                  </div>

                  {!summaryFilters.routeId && (
                    <div className="text-xs text-orange-700 bg-orange-50 px-2.5 py-1.5 rounded-md border border-orange-200">
                      <span className="font-semibold">Route Required:</span> Please select a specific route to generate the stock release summary.
                    </div>
                  )}

                  {summaryData && (
                    <div className="flex justify-end">
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={handlePrintSummary}
                        className="h-7 px-2.5 text-xs flex items-center gap-1.5"
                      >
                        <FileText className="h-3.5 w-3.5" />
                        Print PDF
                      </Button>
                    </div>
                  )}

                  {summaryError && (
                    <div className="text-xs text-red-700 bg-red-50 px-2.5 py-1.5 rounded-md border border-red-200">
                      {summaryError}
                    </div>
                  )}

                  {summaryData && (
                    <div className="space-y-2.5">
                      <div className="bg-blue-50/80 px-3 py-2 rounded-md border border-blue-200/80 flex flex-wrap items-center justify-between gap-2 text-xs">
                        <span className="font-semibold text-blue-900">Route: {summaryData.routeName}</span>
                        <span className="text-blue-800">Delivery Date: <b>{summaryData.deliveryDate}</b></span>
                      </div>

                      <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
                        <div className="border rounded-md px-2.5 py-1.5 text-center bg-white">
                          <div className="text-base font-bold text-blue-600 tabular-nums">{summaryData.totalItems || 0}</div>
                          <div className="text-[10px] text-muted-foreground">Items to Release</div>
                        </div>
                        <div className="border rounded-md px-2.5 py-1.5 text-center bg-white">
                          <div className="text-base font-bold text-green-600 tabular-nums">{summaryData.totalQty || 0}</div>
                          <div className="text-[10px] text-muted-foreground">Total Quantity</div>
                        </div>
                        <div className="border rounded-md px-2.5 py-1.5 text-center bg-white">
                          <div className="text-base font-bold text-green-600 tabular-nums">{summaryData.itemsCanFulfill || 0}</div>
                          <div className="text-[10px] text-muted-foreground">Can Fulfill</div>
                        </div>
                        <div className="border rounded-md px-2.5 py-1.5 text-center bg-white">
                          <div className="text-base font-bold text-red-600 tabular-nums">{summaryData.itemsWithShortage || 0}</div>
                          <div className="text-[10px] text-muted-foreground">Shortage</div>
                        </div>
                      </div>

                      {summaryData.items && summaryData.items.length > 0 && (
                        <div className="border rounded-md overflow-hidden">
                          <div className="max-h-[260px] overflow-y-auto">
                            <Table className="text-[11px]">
                              <TableHeader className="sticky top-0 z-10 bg-slate-100">
                                <TableRow className="h-7 hover:bg-slate-100">
                                  <TableHead className="py-1 px-2 h-7">Item Name</TableHead>
                                  <TableHead className="py-1 px-2 h-7 text-right">Wanted</TableHead>
                                  <TableHead className="py-1 px-2 h-7 text-right">Available</TableHead>
                                  <TableHead className="py-1 px-2 h-7">Status</TableHead>
                                  <TableHead className="py-1 px-2 h-7">Assigned Batches</TableHead>
                                </TableRow>
                              </TableHeader>
                              <TableBody>
                                {summaryData.items.map((item: any, index: number) => (
                                  <TableRow key={index} className={`hover:bg-slate-50 ${!item.canFulfill ? 'bg-red-50/70' : ''}`}>
                                    <TableCell className="py-1 px-2 font-medium">{item.itemColor + ' ' + item.itemName + ' ' + item.itemCountry}</TableCell>
                                    <TableCell className="py-1 px-2 text-right font-semibold text-blue-700 tabular-nums">{item.wantedQty || item.totalQty}</TableCell>
                                    <TableCell className="py-1 px-2 text-right tabular-nums">
                                      <span className={`font-semibold ${item.totalAvailableQty >= item.wantedQty ? 'text-green-600' : 'text-red-600'}`}>
                                        {item.totalAvailableQty}
                                      </span>
                                    </TableCell>
                                    <TableCell className="py-1 px-2">
                                      {item.canFulfill ? (
                                        <Badge variant="default" className="bg-green-600 text-[10px] px-1.5 py-0 h-4">Can Fulfill</Badge>
                                      ) : (
                                        <div className="flex items-center gap-1">
                                          <Badge variant="destructive" className="text-[10px] px-1.5 py-0 h-4">Shortage</Badge>
                                          <span className="text-[10px] text-red-600 font-medium">(-{item.shortageQty})</span>
                                        </div>
                                      )}
                                    </TableCell>
                                    <TableCell className="py-1 px-2">
                                      <div className="flex flex-wrap gap-1">
                                        {item.batches && item.batches.length > 0 ? (
                                          item.batches.map((batch: any, idx: number) => (
                                            <span key={idx} className="text-[10px] bg-blue-50 text-blue-700 border border-blue-200 px-1 py-0 rounded font-mono">
                                              {batch.batchNumber} ({batch.availableQty})
                                            </span>
                                          ))
                                        ) : (
                                          <span className="text-muted-foreground">None</span>
                                        )}
                                      </div>
                                    </TableCell>
                                  </TableRow>
                                ))}
                              </TableBody>
                            </Table>
                          </div>
                        </div>
                      )}

                      <div className="bg-yellow-50/80 px-2.5 py-2 rounded-md border border-yellow-200/80 text-[11px] text-yellow-800">
                        <span className="font-semibold">Stock Keeper Notes:</span> Release items only from assigned batches, release available qty on shortage items, and verify all quantities before handing over to driver.
                      </div>
                    </div>
                  )}

                  {summaryData && summaryData.items && summaryData.items.length === 0 && (
                    <div className="text-center py-6 text-xs text-muted-foreground">
                      No items found for the selected route and date.
                    </div>
                  )}
                </div>
              </DialogContent>
            </Dialog>
            <Dialog onOpenChange={handleDialogOpen}>
              <DialogTrigger asChild>
                {/* Trigger hidden */}
              </DialogTrigger>
              <DialogContent className="max-w-3xl p-3.5 gap-2">
                <DialogHeader className="pb-1.5 border-b space-y-0">
                  <DialogTitle className="text-base font-bold tracking-tight">Create Delivery Order</DialogTitle>
                </DialogHeader>
                <div className="space-y-2.5 text-xs">
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <Label htmlFor="salesOrder" className="text-[11px] text-slate-600">Sales Order</Label>
                      <Select value={selectedSalesOrder} onValueChange={setSelectedSalesOrder} disabled={dialogLoading || !!dialogError}>
                        <SelectTrigger className="h-7 text-xs mt-0.5">
                          <SelectValue placeholder={dialogLoading ? "Loading..." : dialogError ? dialogError : "Select sales order"} />
                        </SelectTrigger>
                        <SelectContent>
                          {salesOrders.map((so) => (
                            <SelectItem className="text-xs" key={so.id} value={so.id}>
                              {so.orderNumber} - {so.Customer?.name || so.customerName}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                    <div>
                      <Label htmlFor="scheduledDate" className="text-[11px] text-slate-600">Scheduled Date</Label>
                      <Input id="scheduledDate" type="date" className="h-7 text-xs mt-0.5" value={scheduledDate} onChange={e => setScheduledDate(e.target.value)} disabled={dialogLoading} />
                    </div>
                  </div>

                  <div>
                    <Label htmlFor="deliveryAddress" className="text-[11px] text-slate-600">Delivery Address</Label>
                    <Input id="deliveryAddress" className="h-7 text-xs mt-0.5" placeholder="Enter delivery address" value={deliveryAddress} onChange={e => setDeliveryAddress(e.target.value)} disabled={dialogLoading} />
                  </div>

                  <div className="grid grid-cols-3 gap-2">
                    <div>
                      <Label htmlFor="driver" className="text-[11px] text-slate-600">Driver</Label>
                      <Select value={selectedDriver} onValueChange={setSelectedDriver} disabled={dialogLoading || !!dialogError}>
                        <SelectTrigger className="h-7 text-xs mt-0.5">
                          <SelectValue placeholder={dialogLoading ? "Loading..." : dialogError ? dialogError : "Select driver"} />
                        </SelectTrigger>
                        <SelectContent>
                          {drivers.map((driver) => (
                            <SelectItem className="text-xs" key={driver.id} value={driver.id}>
                              {driver.name}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                    <div>
                      <Label htmlFor="vehicle" className="text-[11px] text-slate-600">Vehicle</Label>
                      <Select value={selectedVehicle} onValueChange={setSelectedVehicle} disabled={dialogLoading || !!dialogError}>
                        <SelectTrigger className="h-7 text-xs mt-0.5">
                          <SelectValue placeholder={dialogLoading ? "Loading..." : dialogError ? dialogError : "Select vehicle"} />
                        </SelectTrigger>
                        <SelectContent>
                          {vehicles.map((vehicle) => (
                            <SelectItem className="text-xs" key={vehicle.id} value={vehicle.id}>
                              {vehicle.vehicleNumber} - {vehicle.vehicleType}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                    <div>
                      <Label htmlFor="route" className="text-[11px] text-slate-600">Route</Label>
                      <Select value={selectedRoute} onValueChange={setSelectedRoute} disabled={dialogLoading || !!dialogError}>
                        <SelectTrigger className="h-7 text-xs mt-0.5">
                          <SelectValue placeholder={dialogLoading ? "Loading..." : dialogError ? dialogError : "Select route"} />
                        </SelectTrigger>
                        <SelectContent>
                          {routes.map((route) => (
                            <SelectItem className="text-xs" key={route.id} value={route.id}>
                              {route.name || route.routeName}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                  </div>

                  <div>
                    <Label className="text-[11px] text-slate-600">Delivery Items</Label>
                    <div className="border rounded-md p-2.5 space-y-1.5 mt-0.5">
                      <div className="grid grid-cols-4 gap-2 text-[11px] font-medium text-muted-foreground">
                        <span>Item</span>
                        <span>Quantity</span>
                        <span>Unit</span>
                        <span>Weight</span>
                      </div>
                      <div className="grid grid-cols-4 gap-2">
                        <Input className="h-7 text-xs" placeholder="Item name" disabled />
                        <Input className="h-7 text-xs" type="number" placeholder="0" disabled />
                        <Input className="h-7 text-xs" placeholder="kg" disabled />
                        <Input className="h-7 text-xs" placeholder="0.00" disabled />
                      </div>
                    </div>
                  </div>

                  <Button size="sm" className="w-full h-8 text-xs">Create Delivery Order</Button>
                </div>
              </DialogContent>
            </Dialog>

            {/* Export Excel Option */}
            <Button
              variant="outline"
              size="sm"
              onClick={exportDeliveryOrdersExcel}
              disabled={exporting}
              className="h-8 text-xs border-green-600 text-green-700 hover:bg-green-50"
            >
              {exporting ? <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" /> : <FileDown className="h-3.5 w-3.5 mr-1.5" />}
              {exporting ? "Exporting..." : "Export Excel"}
            </Button>

            {/* Stock Release Summary Button */}
            <Button
              variant="outline"
              size="sm"
              className="h-8 text-xs"
              onClick={() => handleShowSummaryDialog()}
              disabled={
                selectedApprovedIds.length === 0 ||
                (getSelectedOrders().some((o: any) => o.status === "Pending") &&
                  getSelectedOrders().some((o: any) => o.status === "Approved"))
              }
            >
              <BarChart3 className="h-3.5 w-3.5 mr-1.5" />
              Stock Release Summary ({selectedApprovedIds.length})
            </Button>
          </div>
        </div>

        {/* Summary Cards - Compact */}
        <div className="grid gap-2.5 grid-cols-2 md:grid-cols-4">
          <Card className="border-l-4 border-l-slate-600">
            <CardContent className="px-3 py-2">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-medium text-muted-foreground">Total Deliveries</span>
                <Truck className="h-3.5 w-3.5 text-slate-500" />
              </div>
              <div className="flex items-baseline justify-between gap-2 mt-1">
                <span className="text-lg font-bold leading-none tabular-nums">{summary?.total || 0}</span>
                <span className="text-[11px] text-muted-foreground">Pending: {summary?.Pending || 0}</span>
              </div>
            </CardContent>
          </Card>

          <Card className="border-l-4 border-l-blue-500">
            <CardContent className="px-3 py-2">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-medium text-muted-foreground">Scheduled</span>
                <Clock className="h-3.5 w-3.5 text-blue-500" />
              </div>
              <div className="flex items-baseline justify-between gap-2 mt-1">
                <span className="text-lg font-bold leading-none tabular-nums">{summary?.Scheduled || 0}</span>
                <span className="text-[11px] text-muted-foreground">Scheduled</span>
              </div>
            </CardContent>
          </Card>

          <Card className="border-l-4 border-l-amber-500">
            <CardContent className="px-3 py-2">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-medium text-muted-foreground">In Transit</span>
                <Truck className="h-3.5 w-3.5 text-amber-500" />
              </div>
              <div className="flex items-baseline justify-between gap-2 mt-1">
                <span className="text-lg font-bold leading-none tabular-nums">{summary?.['In Transit'] || 0}</span>
                <span className="text-[11px] text-muted-foreground">Delivering</span>
              </div>
            </CardContent>
          </Card>

          <Card className="border-l-4 border-l-green-500">
            <CardContent className="px-3 py-2">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-medium text-muted-foreground">Delivered</span>
                <CheckCircle className="h-3.5 w-3.5 text-green-500" />
              </div>
              <div className="flex items-baseline justify-between gap-2 mt-1">
                <span className="text-lg font-bold leading-none tabular-nums">{summary?.Delivered || 0}</span>
                <span className="text-[11px] text-muted-foreground">Completed</span>
              </div>
            </CardContent>
          </Card>
        </div>

        {/* Delivery Orders List */}
        <Card>
          <CardHeader className="p-2 bg-slate-50/70 border-b border-slate-200/80">
            <div className="flex flex-wrap items-center gap-1.5 w-full text-[11px]">
              <div className="relative">
                <Search className="absolute left-2 top-1/2 transform -translate-y-1/2 text-gray-400 h-3 w-3" />
                <Input
                  placeholder="Search deliveries..."
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  className="pl-7 h-7 text-[11px] w-44 sm:w-48 bg-white"
                />
              </div>
              {/* Customer filter */}
              <CustomerSelect
                customers={customers}
                value={customerFilter === ALL_CUSTOMERS ? "" : customerFilter}
                onValueChange={(value) => setCustomerFilter(value ? String(value) : ALL_CUSTOMERS)}
                placeholder="All Customers"
                showMainBadge={true}
                className="h-7 text-[11px] font-normal w-[180px] sm:w-[200px] bg-white"
              />
              {/* Driver filter */}
              <Select
                value={driverFilter}
                onValueChange={setDriverFilter}
              >
                <SelectTrigger className="h-7 text-[11px] w-[135px] bg-white">
                  <SelectValue placeholder="All Drivers" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem className="text-xs" value={ALL_DRIVERS}>All Drivers</SelectItem>
                  {drivers.map((driver) => (
                    <SelectItem className="text-xs" key={driver.id} value={String(driver.id)}>{driver.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {/* Route filter */}
              <Select
                value={routeFilter}
                onValueChange={setRouteFilter}
              >
                <SelectTrigger className="h-7 text-[11px] w-[125px] bg-white">
                  <SelectValue placeholder="All Routes" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem className="text-xs" value={ALL_ROUTES}>All Routes</SelectItem>
                  {routes.map((route) => (
                    <SelectItem className="text-xs" key={route.id} value={String(route.id)}>{route.name || route.routeName}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {/* Status filter */}
              <Select
                value={statusFilter}
                onValueChange={setStatusFilter}
              >
                <SelectTrigger className="h-7 text-[11px] w-[120px] bg-white">
                  <SelectValue placeholder="All Statuses" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem className="text-xs" value={ALL_STATUS}>All Statuses</SelectItem>
                  <SelectItem className="text-xs" value="Pending">Pending</SelectItem>
                  <SelectItem className="text-xs" value="Approved">Approved</SelectItem>
                  <SelectItem className="text-xs" value="Scheduled">Scheduled</SelectItem>
                  <SelectItem className="text-xs" value="Dispatched">Dispatched</SelectItem>
                  <SelectItem className="text-xs" value="In Transit">In Transit</SelectItem>
                  <SelectItem className="text-xs" value="Delivered">Delivered</SelectItem>
                  <SelectItem className="text-xs" value="Finalized">Finalized</SelectItem>
                  <SelectItem className="text-xs" value="Failed">Failed</SelectItem>
                  <SelectItem className="text-xs" value="Cancelled">Cancelled</SelectItem>
                </SelectContent>
              </Select>
              {/* Date filter */}
              <Input
                type="date"
                value={dateFilter}
                onChange={e => setDateFilter(e.target.value)}
                className="h-7 text-[11px] w-[130px] bg-white"
                placeholder="Date"
                min=""
              />
              {(searchTerm || customerFilter !== ALL_CUSTOMERS || statusFilter !== ALL_STATUS || driverFilter !== ALL_DRIVERS || routeFilter !== ALL_ROUTES || dateFilter) && (
                <Button
                  variant="ghost"
                  onClick={clearFilters}
                  size="sm"
                  className="h-7 px-2 text-[11px] text-slate-500 hover:text-red-600 ml-auto flex items-center gap-1"
                >
                  <X className="h-3 w-3" />
                  Clear
                </Button>
              )}
            </div>
          </CardHeader>
          <CardContent className="p-0">
            <div className="overflow-x-auto">
              <Table className="text-[11px]">
                <TableHeader>
                  <TableRow className="bg-slate-100/90 h-7 hover:bg-slate-100/90">
                    <TableHead className="w-7 py-1 px-2 h-7">
                      <input
                        type="checkbox"
                        className="h-3.5 w-3.5 cursor-pointer"
                        checked={
                          deliveryOrders.length > 0 &&
                          deliveryOrders.filter(o => o.status === "Pending" || o.status === "Approved").length > 0 &&
                          deliveryOrders.filter(o => o.status === "Pending" || o.status === "Approved").every(o => selectedApprovedIds?.includes(o.id))
                        }
                        onChange={(e) => {
                          const selectableOrders = deliveryOrders.filter(o => o.status === "Pending" || o.status === "Approved");
                          const selectableIds = selectableOrders.map(o => o.id);

                          if (e.target.checked) {
                            setSelectedApprovedIds(Array.from(new Set([...(selectedApprovedIds || []), ...selectableIds])));
                            setSelectedOrdersMap(prev => {
                              const next = { ...prev };
                              selectableOrders.forEach(o => { next[o.id] = o; });
                              return next;
                            });
                          } else {
                            setSelectedApprovedIds((selectedApprovedIds || []).filter(id => !selectableIds.includes(id)));
                            setSelectedOrdersMap(prev => {
                              const next = { ...prev };
                              selectableIds.forEach(id => { delete next[id]; });
                              return next;
                            });
                          }
                        }}
                      />
                    </TableHead>
                    <TableHead className="py-1 px-2 h-7">Delivery No.</TableHead>
                    <TableHead className="py-1 px-2 h-7">Order Date</TableHead>
                    <TableHead className="py-1 px-2 h-7">Customer</TableHead>
                    <TableHead className="py-1 px-2 h-7">Dispatch</TableHead>
                    <TableHead className="py-1 px-2 h-7">Delivery</TableHead>
                    <TableHead className="py-1 px-2 h-7">Route</TableHead>
                    <TableHead className="py-1 px-2 h-7">Status</TableHead>
                    <TableHead className="py-1 px-2 h-7">Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {deliveryOrders.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={9} className="text-center text-muted-foreground py-6 text-xs">
                        {loading ? "Loading delivery orders..." : "No delivery orders found"}
                      </TableCell>
                    </TableRow>
                  ) : (
                    deliveryOrders.map((order: any) => (
                      <TableRow key={order.id} className="hover:bg-slate-50/90 transition">
                        <TableCell className="py-1.5 px-2">
                          {(order.status === "Pending" || order.status === "Approved") && (
                            <input
                              className={`h-3.5 w-3.5 cursor-pointer ${order.status === "Approved" ? "accent-green-600" : "accent-amber-600"}`}
                              type="checkbox"
                              checked={selectedApprovedIds?.includes(order.id)}
                              onChange={e => {
                                if (e.target.checked) {
                                  setSelectedApprovedIds([...selectedApprovedIds, order.id]);
                                  setSelectedOrdersMap(prev => ({ ...prev, [order.id]: order }));
                                } else {
                                  setSelectedApprovedIds(selectedApprovedIds.filter((id: any) => id !== order.id));
                                  setSelectedOrdersMap(prev => {
                                    const copy = { ...prev };
                                    delete copy[order.id];
                                    return copy;
                                  });
                                }
                              }}
                            />
                          )}
                        </TableCell>
                        <TableCell className="py-1.5 px-2 whitespace-nowrap">
                          <div className="font-semibold text-blue-700 leading-tight">{order.doNumber}</div>
                          <div className="text-muted-foreground text-[10px]">{order.SalesOrder.orderNumber}</div>
                        </TableCell>
                        <TableCell className="py-1.5 px-2 whitespace-nowrap tabular-nums">
                          {format(new Date(order.orderDate), "yyyy-MM-dd")}
                        </TableCell>
                        <TableCell className="py-1.5 px-2 font-medium text-slate-900">
                          {order.SalesOrder.Customer.name}
                        </TableCell>
                        <TableCell className="py-1.5 px-2 whitespace-nowrap tabular-nums">
                          {format(new Date(order.SalesOrder.dispatchDate), "yyyy-MM-dd")}
                        </TableCell>
                        <TableCell className="py-1.5 px-2 whitespace-nowrap tabular-nums">
                          {order.deliveryDate ? format(new Date(order.deliveryDate), "yyyy-MM-dd") : "-"}
                        </TableCell>
                        <TableCell className="py-1.5 px-2 whitespace-nowrap">
                          <div className="flex items-center gap-1">
                            <Route className="h-3 w-3 text-muted-foreground shrink-0" />
                            {order.vehicleId ? (
                              <span className="font-medium text-slate-700">{order.Route?.routeName}</span>
                            ) : (
                              <span className="text-muted-foreground text-[10px]">Not assigned</span>
                            )}
                          </div>
                        </TableCell>
                        <TableCell className="py-1.5 px-2 whitespace-nowrap">
                          <div className="flex items-center gap-1">
                            {getStatusIcon(order.status)}
                            {getStatusBadge(order.status)}
                          </div>
                        </TableCell>
                        <TableCell className="py-1.5 px-2">
                          <div className="flex items-center gap-1">
                            <Button className="h-6 w-6 p-0" variant="outline" size="sm" onClick={() => handleViewDetails(order)} title="View details">
                              <Eye className="h-3.5 w-3.5 text-blue-600" />
                            </Button>
                            <Button className="h-6 w-6 p-0" variant="outline" size="sm" onClick={() => handlePrintPDF(order)} title="Print PDF">
                              <Printer className="h-3.5 w-3.5 text-green-600" />
                            </Button>
                            {order.status === "Pending" && (
                              <>
                                <Button className="h-6 w-6 p-0" variant="outline" size="sm" onClick={() => handleEditOrder(order)} title="Edit">
                                  <Edit className="h-3.5 w-3.5" />
                                </Button>
                                {hasPermission("delivery-orders:delete") && (
                                  <AlertDialog>
                                    <AlertDialogTrigger asChild>
                                      <Button className="h-6 w-6 p-0 hover:bg-red-50 hover:border-red-200" variant="outline" size="sm" title="Delete">
                                        <Trash2 className="h-3.5 w-3.5 text-red-500" />
                                      </Button>
                                    </AlertDialogTrigger>
                                    <AlertDialogContent>
                                      <AlertDialogHeader>
                                        <AlertDialogTitle className="text-red-600">Are you sure?</AlertDialogTitle>
                                        <AlertDialogDescription>
                                          This action cannot be undone. This will permanently delete the Delivery Order.
                                        </AlertDialogDescription>
                                      </AlertDialogHeader>
                                      <AlertDialogFooter>
                                        <AlertDialogCancel>Cancel</AlertDialogCancel>
                                        <AlertDialogAction
                                          className="bg-red-600 hover:bg-red-700 focus:ring-red-500"
                                          onClick={() => handleDelete(order.id!)}
                                        >Delete</AlertDialogAction>
                                      </AlertDialogFooter>
                                    </AlertDialogContent>
                                  </AlertDialog>
                                )}
                              </>
                            )}
                          </div>
                        </TableCell>
                      </TableRow>
                    ))
                  )}
                </TableBody>
              </Table>
            </div>

            {/* Results Summary and Pagination */}
            <ResultsSummary />
            <PaginationControls />
          </CardContent>
        </Card>

        {/* View Details Dialog - Compact */}
        <Dialog open={viewDialogOpen} onOpenChange={setViewDialogOpen}>
          <DialogContent className="max-w-5xl max-h-[92vh] overflow-y-auto p-3.5 gap-2">
            <DialogHeader className="pb-2 border-b space-y-0">
              <div className="flex flex-wrap items-center justify-between gap-2 pr-6">
                <div className="flex items-center gap-1.5 flex-wrap">
                  <DialogTitle className="text-base font-bold tracking-tight">
                    Delivery Order {selectedOrder?.doNumber}
                  </DialogTitle>
                  {selectedOrder && (
                    <>
                      {getStatusBadge(selectedOrder.status)}
                      <span className={`px-1.5 py-0 rounded text-[10px] font-medium leading-5 ${selectedOrder.SalesOrder?.isDelivery
                        ? 'bg-green-100 text-green-700'
                        : 'bg-blue-100 text-blue-700'
                        }`}>
                        {selectedOrder.SalesOrder?.isDelivery ? 'Delivery' : 'Pickup'}
                      </span>
                    </>
                  )}
                </div>
                {selectedOrder?.orderDate && (
                  <span className="text-[11px] text-muted-foreground font-medium">
                    {format(new Date(selectedOrder.orderDate), "dd MMM yyyy")}
                  </span>
                )}
              </div>
            </DialogHeader>
            {selectedOrder && (
              <div className="space-y-2.5 text-xs">
                {/* Cancellation Alert */}
                {selectedOrder.status === "Cancelled" && selectedOrder.cancelReason && (
                  <div className="bg-red-50 px-2.5 py-1.5 rounded-md border border-red-200 flex items-center gap-2 text-xs">
                    <span className="font-semibold text-red-800 shrink-0">Cancelled:</span>
                    <span className="text-red-700">{selectedOrder.cancelReason}</span>
                  </div>
                )}

                {/* Metadata Strip */}
                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-6 gap-x-3 gap-y-1.5 bg-slate-50 border border-slate-200/80 px-2.5 py-2 rounded-md">
                  <div>
                    <div className="text-[10px] uppercase tracking-wide text-muted-foreground">Delivery No.</div>
                    <div className="text-xs font-semibold text-slate-900">{selectedOrder.doNumber}</div>
                  </div>
                  <div>
                    <div className="text-[10px] uppercase tracking-wide text-muted-foreground">Sales Order</div>
                    <div className="text-xs font-medium">{selectedOrder.SalesOrder?.orderNumber || "-"}</div>
                  </div>
                  <div>
                    <div className="text-[10px] uppercase tracking-wide text-muted-foreground">Order Date</div>
                    <div className="text-xs font-medium">{format(new Date(selectedOrder.orderDate), "yyyy-MM-dd")}</div>
                  </div>
                  <div>
                    <div className="text-[10px] uppercase tracking-wide text-muted-foreground">Dispatch Date</div>
                    <div className="text-xs font-medium">{selectedOrder.SalesOrder?.dispatchDate ? format(new Date(selectedOrder.SalesOrder.dispatchDate), "yyyy-MM-dd") : "-"}</div>
                  </div>
                  <div>
                    <div className="text-[10px] uppercase tracking-wide text-muted-foreground">Delivery Date</div>
                    <div className="text-xs font-medium">{selectedOrder.deliveryDate ? format(new Date(selectedOrder.deliveryDate), "yyyy-MM-dd") : "-"}</div>
                  </div>
                  <div>
                    <div className="text-[10px] uppercase tracking-wide text-muted-foreground">Route</div>
                    <div className="text-xs font-medium truncate">{selectedOrder.Route?.routeName || <span className="text-muted-foreground">Not assigned</span>}</div>
                  </div>
                </div>

                {/* Customer & Logistics Strip */}
                <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
                  <div className={cn(
                    "border border-blue-200/70 rounded-md px-2.5 py-1.5 bg-blue-50/60",
                    selectedOrder.SalesOrder?.isDelivery ? "md:col-span-2" : "md:col-span-3"
                  )}>
                    <div className="text-[10px] font-semibold uppercase tracking-wide text-blue-800 mb-0.5">Customer & Address</div>
                    <div className="font-semibold text-xs text-slate-900 leading-tight">{selectedOrder.SalesOrder?.Customer?.name}</div>
                    {selectedOrder.deliveryAddress && (
                      <div className="text-[11px] text-slate-600 mt-0.5 truncate">{selectedOrder.deliveryAddress}</div>
                    )}
                  </div>
                  {selectedOrder.SalesOrder?.isDelivery && (
                    <div className="border border-amber-200/70 rounded-md px-2.5 py-1.5 bg-amber-50/60">
                      <div className="text-[10px] font-semibold uppercase tracking-wide text-amber-800 mb-0.5">Driver & Vehicle</div>
                      <div className="font-semibold text-xs text-slate-900 leading-tight">
                        {selectedOrder.Driver?.name || <span className="text-muted-foreground font-normal">Driver not assigned</span>}
                      </div>
                      <div className="text-[11px] text-slate-600 mt-0.5">
                        {selectedOrder.Vehicle?.vehicleNumber || <span className="text-muted-foreground">Vehicle not assigned</span>}
                      </div>
                    </div>
                  )}
                </div>

                {/* Delivery Items Table */}
                <div>
                  <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-600 mb-1">
                    Delivery Items ({selectedOrder.DeliveryOrderItems?.length || 0})
                  </div>
                  <div className="border rounded-md overflow-hidden">
                    <div className="max-h-[240px] overflow-y-auto">
                      <Table className="text-[11px]">
                        <TableHeader className="sticky top-0 z-10 bg-slate-100">
                          <TableRow className="h-7 hover:bg-slate-100">
                            <TableHead className="py-1 px-2 h-7">Item</TableHead>
                            <TableHead className="py-1 px-2 h-7 text-right">Quantity</TableHead>
                            <TableHead className="py-1 px-2 h-7">Assigned Batch</TableHead>
                            <TableHead className="py-1 px-2 h-7">Release Store</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {selectedOrder.DeliveryOrderItems && selectedOrder.DeliveryOrderItems.length > 0 ? (
                            selectedOrder.DeliveryOrderItems.map((item: any, idx: number) => {
                              const summaryItems = selectedOrder.SummaryItems?.filter((summary: any) =>
                                summary.deliveryOrderItemId === item.id
                              ) || []

                              return (
                                <TableRow key={idx} className="hover:bg-slate-50/80">
                                  <TableCell className="font-medium py-1 px-2 text-slate-900">{item.Item?.name}</TableCell>
                                  <TableCell className="py-1 px-2 text-right tabular-nums whitespace-nowrap">
                                    <span className="font-medium">{item.qty} {item.Item?.unit}</span>
                                    {Number(item.freeQty || 0) > 0 && (
                                      <Badge variant="secondary" className="ml-1 bg-purple-50 text-purple-700 font-semibold border border-purple-200 text-[10px] px-1 py-0 h-4">
                                        +{item.freeQty}F
                                      </Badge>
                                    )}
                                    {(selectedOrder?.status === "Finalized" || selectedOrder?.status === "Delivered") && (
                                      <span className="ml-1.5 text-[10px] text-green-700 font-medium">
                                        (Acc: {item.acceptedQty} {item.Item?.unit})
                                      </span>
                                    )}
                                  </TableCell>
                                  <TableCell className="py-1 px-2">
                                    {item?.Batch ? (
                                      <span className="font-mono text-[10px] bg-slate-100 px-1.5 py-0.5 rounded">{item?.Batch?.batchNumber}</span>
                                    ) : (
                                      <span className="text-muted-foreground">No batch</span>
                                    )}
                                  </TableCell>
                                  <TableCell className="py-1 px-2">
                                    {item.storeId ? (
                                      <span className="font-medium text-blue-700">
                                        {item.ReleaseStore?.name || stores.find(s => s.id === item.storeId)?.name || 'Store not found'}
                                      </span>
                                    ) : summaryItems.length > 0 ? (
                                      <div className="flex flex-wrap gap-1">
                                        {summaryItems.map((summary: any, summaryIdx: number) => (
                                          <span key={summaryIdx} className="text-slate-600">
                                            {summary.ReleaseStore?.name || 'Not assigned'}
                                          </span>
                                        ))}
                                      </div>
                                    ) : (
                                      <span className="text-muted-foreground">No store</span>
                                    )}
                                  </TableCell>
                                </TableRow>
                              )
                            })
                          ) : (
                            <TableRow>
                              <TableCell colSpan={4} className="text-center text-muted-foreground py-4 text-xs">
                                No delivery items found
                              </TableCell>
                            </TableRow>
                          )}
                        </TableBody>
                      </Table>
                    </div>
                  </div>
                </div>

                {/* Finalization section for In Transit orders */}
                {selectedOrder?.status === "In Transit" && (
                  <div className="space-y-2">
                    <div className="bg-orange-50 px-2.5 py-2 rounded-md border border-orange-200 flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <span className="font-semibold text-orange-900">Delivery Finalization:</span>
                        <span className="text-[11px] text-orange-700 ml-1.5">Record actual quantities received to update inventory and complete delivery.</span>
                      </div>
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={handleQuickFillAccepted}
                        disabled={finalizeLoading}
                        className="h-7 px-2 text-xs text-green-700 border-green-300 hover:bg-green-50 bg-white"
                      >
                        Quick Fill - All Accepted
                      </Button>
                    </div>

                    {finalizeError && (
                      <div className="bg-red-50 px-2.5 py-1.5 rounded-md border border-red-200 text-red-700 text-xs">
                        {finalizeError}
                      </div>
                    )}

                    <div className="border rounded-md overflow-hidden">
                      <div className="max-h-[220px] overflow-y-auto">
                        <Table className="text-[11px]">
                          <TableHeader className="sticky top-0 z-10 bg-slate-100">
                            <TableRow className="h-7 hover:bg-slate-100">
                              <TableHead className="py-1 px-2 h-7">Item</TableHead>
                              <TableHead className="py-1 px-2 h-7 text-right">Orig. Qty</TableHead>
                              <TableHead className="py-1 px-2 h-7">Accepted</TableHead>
                              <TableHead className="py-1 px-2 h-7">Rejected</TableHead>
                              <TableHead className="py-1 px-2 h-7">Damaged</TableHead>
                              <TableHead className="py-1 px-2 h-7">Weight Diff</TableHead>
                              <TableHead className="py-1 px-2 h-7 text-right">Check</TableHead>
                            </TableRow>
                          </TableHeader>
                          <TableBody>
                            {selectedOrder.DeliveryOrderItems?.map((item: any, idx: number) => {
                              const quantities = itemQuantities[item.id] || {
                                acceptedQty: item.qty,
                                rejectedQty: 0,
                                damagedQty: 0,
                                weightDiffQty: 0
                              }

                              const totalCheck = quantities.acceptedQty + quantities.rejectedQty +
                                quantities.damagedQty + quantities.weightDiffQty
                              const isValid = totalCheck === item.qty

                              return (
                                <TableRow key={idx} className={`hover:bg-slate-50 ${!isValid ? 'bg-red-50/70' : ''}`}>
                                  <TableCell className="py-1 px-2 font-medium">
                                    {item.Item?.name}
                                    {item.Item?.unit && <span className="ml-1 text-[10px] text-muted-foreground">({item.Item.unit})</span>}
                                  </TableCell>
                                  <TableCell className="py-1 px-2 text-right font-semibold text-blue-700 tabular-nums">
                                    {item.qty}
                                  </TableCell>
                                  <TableCell className="py-1 px-2">
                                    <Input
                                      type="number"
                                      min="0"
                                      max={item.qty}
                                      value={quantities.acceptedQty}
                                      onChange={(e) => updateItemQuantity(item.id, 'acceptedQty', Number(e.target.value))}
                                      className="w-16 h-7 px-1.5 text-xs"
                                      disabled={finalizeLoading}
                                    />
                                  </TableCell>
                                  <TableCell className="py-1 px-2">
                                    <Input
                                      type="number"
                                      min="0"
                                      value={quantities.rejectedQty}
                                      onChange={(e) => updateItemQuantity(item.id, 'rejectedQty', Number(e.target.value))}
                                      className="w-16 h-7 px-1.5 text-xs"
                                      disabled={finalizeLoading}
                                    />
                                  </TableCell>
                                  <TableCell className="py-1 px-2">
                                    <Input
                                      type="number"
                                      min="0"
                                      value={quantities.damagedQty}
                                      onChange={(e) => updateItemQuantity(item.id, 'damagedQty', Number(e.target.value))}
                                      className="w-16 h-7 px-1.5 text-xs"
                                      disabled={finalizeLoading}
                                    />
                                  </TableCell>
                                  <TableCell className="py-1 px-2">
                                    <Input
                                      type="number"
                                      value={quantities.weightDiffQty}
                                      onChange={(e) => updateItemQuantity(item.id, 'weightDiffQty', Number(e.target.value))}
                                      className="w-16 h-7 px-1.5 text-xs"
                                      disabled={finalizeLoading}
                                    />
                                  </TableCell>
                                  <TableCell className="py-1 px-2 text-right tabular-nums">
                                    <span className={`font-semibold ${isValid ? 'text-green-600' : 'text-red-600'}`}>
                                      {totalCheck}
                                    </span>
                                    {!isValid && (
                                      <div className="text-[10px] text-red-500 leading-tight">
                                        {totalCheck > item.qty ? 'Over' : 'Under'} {Math.abs(totalCheck - item.qty)}
                                      </div>
                                    )}
                                  </TableCell>
                                </TableRow>
                              )
                            })}
                          </TableBody>
                        </Table>
                      </div>
                    </div>

                    {/* Compact Finalization Summary */}
                    <div className="bg-blue-50/70 px-3 py-2 rounded-md border border-blue-200/80 grid grid-cols-4 gap-2 text-center text-xs tabular-nums">
                      <div>
                        <div className="font-bold text-sm text-green-700">{Object.values(itemQuantities).reduce((sum, qty) => sum + qty.acceptedQty, 0)}</div>
                        <div className="text-[10px] text-green-800">Accepted</div>
                      </div>
                      <div>
                        <div className="font-bold text-sm text-red-600">{Object.values(itemQuantities).reduce((sum, qty) => sum + qty.rejectedQty, 0)}</div>
                        <div className="text-[10px] text-red-700">Rejected</div>
                      </div>
                      <div>
                        <div className="font-bold text-sm text-orange-600">{Object.values(itemQuantities).reduce((sum, qty) => sum + qty.damagedQty, 0)}</div>
                        <div className="text-[10px] text-orange-700">Damaged</div>
                      </div>
                      <div>
                        <div className="font-bold text-sm text-purple-600">{Object.values(itemQuantities).reduce((sum, qty) => sum + qty.weightDiffQty, 0)}</div>
                        <div className="text-[10px] text-purple-700">Weight Diff</div>
                      </div>
                    </div>

                    <div className="flex justify-end gap-1.5 pt-2 border-t">
                      <Button size="sm" variant="outline" className="h-7 px-2.5 text-xs" onClick={() => setViewDialogOpen(false)} disabled={finalizeLoading}>
                        Cancel
                      </Button>
                      <Button
                        size="sm"
                        onClick={handleFinalizeDelivery}
                        disabled={
                          finalizeLoading ||
                          Object.keys(itemQuantities).length === 0 ||
                          selectedOrder?.DeliveryOrderItems?.some((item: any) => {
                            const quantities = itemQuantities[item.id] || {}
                            const total = (quantities.acceptedQty || 0) + (quantities.rejectedQty || 0) +
                              (quantities.damagedQty || 0) + (quantities.weightDiffQty || 0)
                            return total !== item.qty
                          })
                        }
                        className="h-7 px-2.5 text-xs bg-green-600 hover:bg-green-700"
                      >
                        {finalizeLoading ? "Finalizing..." : "Finalize Delivery"}
                      </Button>
                    </div>
                  </div>
                )}

                {/* Confirm Delivery section for Dispatched orders */}
                {selectedOrder?.status === "Dispatched" && (
                  <div className="space-y-2">
                    <div className="bg-green-50 px-3 py-2 rounded-md border border-green-200 flex items-center justify-between gap-2">
                      <div className="text-xs text-green-800">
                        <span className="font-semibold">Delivery Dispatched:</span> Click confirm to mark this order as delivered.
                      </div>
                      <div className="flex gap-1.5 shrink-0">
                        <Button size="sm" variant="outline" className="h-7 px-2.5 text-xs bg-white" onClick={() => setViewDialogOpen(false)} disabled={confirmLoading}>
                          Close
                        </Button>
                        <Button size="sm" onClick={handleConfirmDelivered} disabled={confirmLoading} className="h-7 px-2.5 text-xs bg-blue-600 hover:bg-blue-700">
                          {confirmLoading ? "Confirming..." : "Confirm Delivered"}
                        </Button>
                      </div>
                    </div>
                    {confirmError && (
                      <div className="bg-red-50 px-2.5 py-1.5 rounded-md border border-red-200 text-red-700 text-xs">
                        {confirmError}
                      </div>
                    )}
                  </div>
                )}

                {/* Stock Release Summary for Scheduled orders */}
                {selectedOrder.SummaryItems && selectedOrder.SummaryItems.length > 0 && selectedOrder.status === "Scheduled" && (
                  <div className="bg-blue-50/70 px-3 py-2 rounded-md border border-blue-200/80 space-y-2">
                    <div className="grid grid-cols-4 gap-2 text-center tabular-nums">
                      <div>
                        <div className="text-sm font-bold text-blue-700">{selectedOrder.SummaryItems.length}</div>
                        <div className="text-[10px] text-blue-800">Items</div>
                      </div>
                      <div>
                        <div className="text-sm font-bold text-purple-700">
                          {selectedOrder.SummaryItems.reduce((acc: number, item: any) => acc + Number(item.qty || 0), 0)}
                        </div>
                        <div className="text-[10px] text-purple-800">Total Qty</div>
                      </div>
                      <div>
                        <div className="text-sm font-bold text-green-700">
                          {selectedOrder.SummaryItems.filter((item: any) => item.isReleased).reduce((acc: number, item: any) => acc + Number(item.qty || 0), 0)}
                        </div>
                        <div className="text-[10px] text-green-800">Released</div>
                      </div>
                      <div>
                        <div className="text-sm font-bold text-orange-600">
                          {selectedOrder.SummaryItems.filter((item: any) => !item.isReleased).reduce((acc: number, item: any) => acc + Number(item.qty || 0), 0)}
                        </div>
                        <div className="text-[10px] text-orange-700">Pending</div>
                      </div>
                    </div>
                    {Array.from(new Set(selectedOrder.SummaryItems.map((item: any) => item.summaryDate?.split('T')[0]))).map((date: any) => (
                      <div key={date} className="pt-1.5 border-t border-blue-200/70 flex flex-wrap justify-between text-[11px] text-blue-800">
                        <span>Summary Date: <b>{date ? format(new Date(date), "dd/MM/yyyy") : 'No date'}</b></span>
                        <span>
                          Items: <b>{selectedOrder.SummaryItems.filter((item: any) => item.summaryDate?.split('T')[0] === date).length}</b> • Qty: <b>{selectedOrder.SummaryItems.filter((item: any) => item.summaryDate?.split('T')[0] === date).reduce((acc: number, item: any) => acc + Number(item.qty || 0), 0)}</b>
                        </span>
                      </div>
                    ))}
                  </div>
                )}

                {/* Compact Footer Actions (when not In Transit / Dispatched) */}
                {selectedOrder?.status !== "In Transit" && selectedOrder?.status !== "Dispatched" && (
                  <div className="flex justify-between items-center pt-2 border-t gap-2">
                    <div>
                      {selectedOrder?.status === "Approved" && (
                        <Button
                          size="sm"
                          variant="outline"
                          className="h-7 px-2.5 text-xs text-red-600 border-red-300 hover:bg-red-50 hover:text-red-700"
                          onClick={() => {
                            setCancelReason("")
                            setCancelReasonError("")
                            setCancelDialogOpen(true)
                          }}
                        >
                          <XCircle className="h-3.5 w-3.5 mr-1.5" />
                          Cancel Delivery Order
                        </Button>
                      )}
                    </div>
                    <div className="flex items-center gap-1.5">
                      {((selectedOrder.Route?.id && selectedOrder.Driver?.id) || !selectedOrder.SalesOrder?.isDelivery)
                        && selectedOrder.status !== "Approved"
                        && selectedOrder.status !== "Scheduled"
                        && selectedOrder.status !== "Dispatched"
                        && selectedOrder.status !== "Delivered"
                        && selectedOrder.status !== "Cancelled"
                        && selectedOrder.DeliveryOrderItems?.every((item: any) => item.storeId)
                        && (
                          <Button
                            size="sm"
                            className="h-7 px-2.5 text-xs bg-green-600 text-white hover:bg-green-700"
                            onClick={() => handleApproveOrder(selectedOrder)}
                            disabled={approveLoading}
                          >
                            {approveLoading ? (
                              <>
                                <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                                Approving...
                              </>
                            ) : (
                              "Approve Delivery Order"
                            )}
                          </Button>
                        )}
                      <Button size="sm" variant="outline" className="h-7 px-2.5 text-xs" onClick={() => setViewDialogOpen(false)}>
                        Close
                      </Button>
                    </div>
                  </div>
                )}
              </div>
            )}
          </DialogContent>
        </Dialog>

        {/* Cancel Delivery Order Dialog - Compact */}
        <Dialog open={cancelDialogOpen} onOpenChange={(open) => {
          if (!cancelLoading) {
            setCancelDialogOpen(open)
            if (!open) {
              setCancelReason("")
              setCancelReasonError("")
            }
          }
        }}>
          <DialogContent className="max-w-md p-3.5 gap-2">
            <DialogHeader className="pb-1.5 border-b space-y-0">
              <DialogTitle className="text-sm font-bold text-red-600 flex items-center gap-1.5">
                <XCircle className="h-4 w-4 text-red-600" />
                Cancel Delivery Order
              </DialogTitle>
            </DialogHeader>
            <div className="space-y-2.5 text-xs">
              <p className="text-muted-foreground leading-relaxed">
                Are you sure you want to cancel Delivery Order <strong className="text-slate-900">{selectedOrder?.doNumber}</strong>?
                {selectedOrder?.SalesOrder?.orderNumber && (
                  <> This will also cancel Sales Order <strong className="text-slate-900">{selectedOrder.SalesOrder.orderNumber}</strong>.</>
                )}
              </p>

              <div className="space-y-1">
                <Label htmlFor="cancelReasonInput" className="text-[11px] font-medium text-slate-700">
                  Cancellation Reason <span className="text-red-500">*</span>
                </Label>
                <Textarea
                  id="cancelReasonInput"
                  placeholder="Enter reason for cancellation (required)..."
                  value={cancelReason}
                  onChange={(e) => {
                    setCancelReason(e.target.value)
                    if (cancelReasonError && e.target.value.trim()) {
                      setCancelReasonError("")
                    }
                  }}
                  className={cn(
                    "min-h-[75px] text-xs resize-none",
                    cancelReasonError && "border-red-500 focus-visible:ring-red-500"
                  )}
                />
                {cancelReasonError && (
                  <p className="text-[11px] text-red-600 font-medium">{cancelReasonError}</p>
                )}
              </div>
            </div>
            <div className="flex justify-end gap-1.5 pt-2 border-t">
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-7 px-2.5 text-xs"
                onClick={() => setCancelDialogOpen(false)}
                disabled={cancelLoading}
              >
                Keep Order
              </Button>
              <Button
                type="button"
                size="sm"
                className="h-7 px-2.5 text-xs bg-red-600 hover:bg-red-700 text-white"
                onClick={handleCancelOrder}
                disabled={cancelLoading || !cancelReason.trim()}
              >
                {cancelLoading ? (
                  <>
                    <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                    Cancelling...
                  </>
                ) : (
                  "Yes, Cancel Order"
                )}
              </Button>
            </div>
          </DialogContent>
        </Dialog>

        {/* Edit Delivery Order Dialog - Compact */}
        <Dialog open={editDialogOpen} onOpenChange={setEditDialogOpen}>
          <DialogContent className="max-w-6xl max-h-[92vh] overflow-y-auto p-3.5 gap-2">
            <DialogHeader className="pb-1.5 border-b space-y-0">
              <div className="flex items-center justify-between gap-2 pr-6">
                <div className="flex items-center gap-2">
                  <DialogTitle className="text-base font-bold tracking-tight">
                    Edit Delivery Order {editOrder?.doNumber ? `— ${editOrder.doNumber}` : ""}
                  </DialogTitle>
                  {editOrder && (
                    <span className={`px-1.5 py-0 rounded text-[10px] font-medium leading-5 ${editOrder.SalesOrder?.isDelivery
                      ? 'bg-green-100 text-green-700'
                      : 'bg-blue-100 text-blue-700'
                      }`}>
                      {editOrder.SalesOrder?.isDelivery ? 'Delivery' : 'Pickup'}
                    </span>
                  )}
                </div>
                {editOrder?.SalesOrder?.orderNumber && (
                  <span className="text-[11px] text-muted-foreground font-mono">SO: {editOrder.SalesOrder.orderNumber}</span>
                )}
              </div>
            </DialogHeader>
            {editOrder && (
              <div className="space-y-2.5 text-xs">
                {/* Compact Form Strip */}
                <div className="bg-slate-50/70 border border-slate-200/80 rounded-md p-2.5 space-y-2">
                  <div className="grid grid-cols-2 md:grid-cols-6 gap-2">
                    <div>
                      <Label htmlFor="doNumber" className="text-[11px] text-slate-600">Delivery Order</Label>
                      <Input id="doNumber" className="h-7 text-xs mt-0.5 bg-white" value={editOrder.doNumber} disabled />
                    </div>
                    <div>
                      <Label htmlFor="salesOrderNumber" className="text-[11px] text-slate-600">Sales Order</Label>
                      <Input id="salesOrderNumber" className="h-7 text-xs mt-0.5 bg-white" value={editOrder.SalesOrder?.orderNumber} disabled />
                    </div>
                    <div className="col-span-2">
                      <Label htmlFor="customerName" className="text-[11px] text-slate-600">Customer</Label>
                      <Input id="customerName" className="h-7 text-xs mt-0.5 bg-white" value={editOrder.SalesOrder?.Customer?.name} disabled />
                    </div>
                    <div>
                      <Label htmlFor="scheduledDate" className="text-[11px] text-slate-600">Delivery Date</Label>
                      <Input id="scheduledDate" type="date" className="h-7 text-xs mt-0.5 bg-white" value={editScheduledDate} onChange={e => setEditScheduledDate(e.target.value)} disabled />
                    </div>
                    <div>
                      <Label htmlFor="dispatchDate" className="text-[11px] text-slate-600">Dispatch Date</Label>
                      <Input id="dispatchDate" type="date" className="h-7 text-xs mt-0.5 bg-white" value={format(new Date(editOrder.SalesOrder.dispatchDate), "yyyy-MM-dd")} disabled />
                    </div>
                  </div>

                  <div className="grid grid-cols-2 md:grid-cols-6 gap-2">
                    <div className={editOrder.SalesOrder?.isDelivery ? "col-span-2 md:col-span-3" : "col-span-2 md:col-span-6"}>
                      <Label htmlFor="deliveryAddress" className="text-[11px] text-slate-600">Delivery Address</Label>
                      <Input
                        id="deliveryAddress"
                        className="h-7 text-xs mt-0.5 bg-white"
                        placeholder="Enter delivery address"
                        value={editDeliveryAddress}
                        onChange={e => setEditDeliveryAddress(e.target.value)}
                        disabled={editLoading}
                      />
                    </div>
                    {editOrder.SalesOrder?.isDelivery && (
                      <>
                        <div>
                          <Label htmlFor="route" className="text-[11px] text-slate-600">Route *</Label>
                          <Select value={editRoute} onValueChange={setEditRoute} disabled={editLoading}>
                            <SelectTrigger className="h-7 text-xs mt-0.5 bg-white">
                              <SelectValue placeholder="Select route" />
                            </SelectTrigger>
                            <SelectContent>
                              {routes.map((route) => (
                                <SelectItem className="text-xs" key={route.id} value={String(route.id)}>
                                  {route.name || route.routeName}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        </div>
                        <div>
                          <Label htmlFor="driver" className="text-[11px] text-slate-600">Driver</Label>
                          <Select value={editDriver} onValueChange={setEditDriver} disabled={editLoading}>
                            <SelectTrigger className="h-7 text-xs mt-0.5 bg-white">
                              <SelectValue placeholder="Select driver" />
                            </SelectTrigger>
                            <SelectContent>
                              {drivers.map((driver) => (
                                <SelectItem className="text-xs" key={driver.id} value={String(driver.id)}>
                                  {driver.name}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        </div>
                        <div>
                          <Label htmlFor="vehicle" className="text-[11px] text-slate-600">Vehicle</Label>
                          <Select value={editVehicle} onValueChange={setEditVehicle} disabled={editLoading}>
                            <SelectTrigger className="h-7 text-xs mt-0.5 bg-white">
                              <SelectValue placeholder="Select vehicle" />
                            </SelectTrigger>
                            <SelectContent>
                              {vehicles.map((vehicle) => (
                                <SelectItem className="text-xs" key={vehicle.id} value={String(vehicle.id)}>
                                  {vehicle.vehicleNumber} - {vehicle.vehicleType}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        </div>
                      </>
                    )}
                  </div>
                </div>

                {/* Compact Delivery Items Table */}
                <div>
                  <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-600 mb-1">
                    Delivery Items ({editItems.length})
                  </div>
                  <div className="border rounded-md overflow-hidden">
                    <div className="max-h-[280px] overflow-y-auto">
                      <Table className="text-[11px]">
                        <TableHeader className="sticky top-0 z-10 bg-slate-100">
                          <TableRow className="h-7 hover:bg-slate-100">
                            <TableHead className="py-1 px-2 h-7">Item</TableHead>
                            <TableHead className="py-1 px-2 h-7">Quantity</TableHead>
                            <TableHead className="py-1 px-2 h-7">Unit</TableHead>
                            <TableHead className="py-1 px-2 h-7">Assigned Batch</TableHead>
                            <TableHead className="py-1 px-2 h-7">Release Store</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {editItems.map((item, index) => {
                            const unit = item.Item?.unit || ""
                            const batchAvailability = item.batchAvailability
                            const selectedBatchId = editItemBatches[item.id]

                            return (
                              <TableRow key={index} className="hover:bg-slate-50/70">
                                <TableCell className="py-1 px-2 font-medium">
                                  <div className="text-slate-900 leading-tight">{item.Item?.name}</div>
                                  {item.Item?.barcode && (
                                    <div className="text-[10px] text-muted-foreground">{item.Item.barcode}</div>
                                  )}
                                </TableCell>
                                <TableCell className="py-1 px-2">
                                  <div className="flex items-center gap-1.5">
                                    <Input
                                      type="number"
                                      placeholder="Qty"
                                      value={item.qty}
                                      onChange={e => {
                                        const updated = [...editItems]
                                        updated[index].qty = Number(e.target.value)
                                        setEditItems(updated)
                                      }}
                                      className="w-20 h-7 px-1.5 text-xs"
                                    />
                                    {Number(item.freeQty || item.freeIssueQty || 0) > 0 && (
                                      <Badge variant="secondary" className="bg-purple-50 text-purple-700 font-semibold border border-purple-200 text-[10px] px-1 py-0 h-4 whitespace-nowrap">
                                        +{item.freeQty || item.freeIssueQty}F
                                      </Badge>
                                    )}
                                  </div>
                                </TableCell>
                                <TableCell className="py-1 px-2 text-muted-foreground">{unit}</TableCell>
                                <TableCell className="py-1 px-2">
                                  {batchAvailability?.batches && batchAvailability.batches.length > 0 ? (
                                    <Select
                                      value={selectedBatchId}
                                      onValueChange={(value) => {
                                        setEditItemBatches(prev => ({
                                          ...prev,
                                          [item.id]: value
                                        }))
                                      }}
                                      disabled={editLoading}
                                    >
                                      <SelectTrigger className="w-full h-7 text-xs">
                                        <SelectValue placeholder="Select batch" />
                                      </SelectTrigger>
                                      <SelectContent>
                                        {batchAvailability.batches.map((batch: any) => (
                                          <SelectItem className="text-xs" key={batch.batchId} value={String(batch.batchId)}>
                                            <div className="flex flex-col">
                                              <span className="font-medium">{batch.batchNumber}</span>
                                              <span className="text-[10px] text-muted-foreground">
                                                Qty: {batch.availableQuantity} | GRN: {batch.grnNumber}
                                                {batch.expireDate && ` | Exp: ${format(new Date(batch.expireDate), "yyyy-MM-dd")}`}
                                              </span>
                                            </div>
                                          </SelectItem>
                                        ))}
                                      </SelectContent>
                                    </Select>
                                  ) : (
                                    <span className="text-muted-foreground">No batches</span>
                                  )}
                                </TableCell>
                                <TableCell className="py-1 px-2">
                                  <Select
                                    value={editItemStores[item.id]}
                                    onValueChange={(value) => {
                                      setEditItemStores(prev => ({
                                        ...prev,
                                        [item.id]: value
                                      }))
                                    }}
                                    disabled={editLoading}
                                  >
                                    <SelectTrigger className="w-full h-7 text-xs">
                                      <SelectValue placeholder="Select store" />
                                    </SelectTrigger>
                                    <SelectContent>
                                      {stores.map((store: any) => {
                                        const itemStock = (editItemStocks[item.id] || []).find((s: any) => s.storeId === store.id)
                                        const availableQty = itemStock?.availableQty || 0
                                        const hasSufficient = availableQty >= item.qty

                                        return (
                                          <SelectItem className="text-xs" key={store.id} value={String(store.id)}>
                                            <div className="flex items-center justify-between w-full min-w-[180px] gap-2">
                                              <span>{store.name}</span>
                                              <Badge
                                                variant={hasSufficient ? "outline" : "secondary"}
                                                className={cn(
                                                  "text-[10px] px-1 py-0 h-4",
                                                  hasSufficient
                                                    ? "text-green-600 border-green-200 bg-green-50"
                                                    : "text-red-500 bg-red-50"
                                                )}
                                              >
                                                {availableQty} {unit}
                                              </Badge>
                                            </div>
                                          </SelectItem>
                                        )
                                      })}
                                    </SelectContent>
                                  </Select>
                                </TableCell>
                              </TableRow>
                            )
                          })}
                        </TableBody>
                      </Table>
                    </div>
                  </div>
                </div>

                {/* Compact Footer */}
                <div className="flex justify-between items-center pt-2 border-t gap-2">
                  <span className="text-[11px] text-muted-foreground">
                    Items: <b className="text-slate-900">{editItems.length}</b>
                  </span>
                  <div className="flex items-center gap-1.5">
                    <Button size="sm" variant="outline" className="h-8 px-3 text-xs" onClick={() => setEditDialogOpen(false)} disabled={editLoading}>
                      Cancel
                    </Button>
                    <Button size="sm" className="h-8 px-3 text-xs" onClick={handleSaveEdit} disabled={editLoading}>
                      {editLoading ? "Saving..." : "Save Changes"}
                    </Button>
                  </div>
                </div>
                {editError && <div className="text-xs text-red-600 font-medium">{editError}</div>}
              </div>
            )}
          </DialogContent>
        </Dialog>
      </div>
    </ERPLayout>
  )

}
