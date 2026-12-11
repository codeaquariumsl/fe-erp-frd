"use client"

import * as XLSX from "xlsx"

import { Fragment, useEffect, useState, useMemo, useRef } from "react"
// Customer filter state for sales orders
import { salesOrdersApi, SalesOrder, SalesOrderItem, customersApi, Customer, timeSlotsApi, itemsApi, locationsApi, Location, usersApi, User, accountingReportsApi, routesApi, Route, stockApi } from "@/lib/api"

// Extended Customer interface with routes
interface CustomerWithRoutes extends Customer {
  routes?: Array<{
    id: number
    routeName: string
    days: string[]
  }>
}


import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { ERPLayout } from "@/components/layouts/erp-layout"
import { Input } from "@/components/ui/input"
import { Badge } from "@/components/ui/badge"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { Calendar } from "@/components/ui/calendar"
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command"
import { Plus, Search, MoreHorizontal, ShoppingCart, TrendingUp, Clock, CheckCircle, Eye, Edit, Trash2, CircleDot, Send, Truck, CheckCircle2, Package, AlertTriangle, HourglassIcon, ChevronsUpDown, Check, X, FileDown, Loader2, CalendarIcon, Users, List, ChevronDown, ChevronRight } from "lucide-react"
import { CustomerSelect } from "@/components/customer/customer-select"
import { format } from "date-fns"
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger } from "@/components/ui/alert-dialog"
import { toastr } from "@/lib/toastr"
import { sendSalesOrderSMS } from "@/lib/sms"
import { Switch } from "@/components/ui/switch"
import { cn } from "@/lib/utils"

// Helper function to calculate discountedAmount, excludingTaxAmount, and total
const calculateItemTotals = (
  quantity: number,
  sellingPrice: number,
  discountPercentage: number,
  isTaxItem: boolean,
  isTaxInvoice: boolean,
  taxRate: number = 0.18
) => {
  // Calculate discounted amount
  const discountedAmount = sellingPrice * ((discountPercentage || 0) / 100)

  // Calculate amount after discount
  const afterDiscount = sellingPrice - discountedAmount

  // Calculate excluding tax amount
  const excludingTaxAmount = isTaxItem
    ? afterDiscount / (1 + taxRate)
    : afterDiscount

  // Calculate total (quantity * excluding tax amount)
  const total = quantity * excludingTaxAmount

  return {
    discountedAmount: Number(discountedAmount),
    afterDiscount: Number(afterDiscount),
    excludingTaxAmount: Number(excludingTaxAmount),
    total: Number(total)
  }
}

// Helper function to calculate free issue quantity based on item promotion rules
const calculateFreeIssueQty = (itemObj: any, qty: number): number => {
  if (!itemObj || !qty || qty <= 0) return 0
  const item = itemObj.item || itemObj.Item || itemObj
  if (!item || !item.isFreeIssue) return 0
  const triggerQty = Number(item.freeIssuePerCount) || 0
  const freeQty = Number(item.freeIssueCount) || 0
  if (triggerQty <= 0 || freeQty <= 0 || qty < triggerQty) return 0
  return Math.floor(qty / triggerQty) * freeQty
}

interface CustomerOrderGroup {
  key: string
  customerId: number
  customerName: string
  customerType: string
  customerAddress?: string
  contactNumber: string
  orderCount: number
  pendingCount: number
  approvedCount: number
  rejectedCount: number
  cancelledCount: number
  deliveredCount: number
  totalAmount: number
  latestOrderDate: string
  orders: SalesOrder[]
}

const groupOrdersByCustomer = (orders: SalesOrder[]): CustomerOrderGroup[] => {
  const map = new Map<string, CustomerOrderGroup>()

  orders.forEach((order) => {
    const customerId = Number(order.customerId || 0)
    const customerName = order.customerName?.trim() || `Customer #${customerId || "Unknown"}`
    const key = customerId > 0 ? `id_${customerId}` : `name_${customerName.toLowerCase()}`

    if (!map.has(key)) {
      map.set(key, {
        key,
        customerId,
        customerName,
        customerType: order.customerType || "",
        customerAddress: order.deliveryAddress || order.Customer?.address || "",
        contactNumber: order.contactNumber || order.Customer?.contactNumber || "",
        orderCount: 0,
        pendingCount: 0,
        approvedCount: 0,
        rejectedCount: 0,
        cancelledCount: 0,
        deliveredCount: 0,
        totalAmount: 0,
        latestOrderDate: "",
        orders: [],
      })
    }

    const group = map.get(key)!
    if (!group.customerAddress && (order.deliveryAddress || order.Customer?.address)) {
      group.customerAddress = order.deliveryAddress || order.Customer?.address || ""
    }
    if (!group.contactNumber && (order.contactNumber || order.Customer?.contactNumber)) {
      group.contactNumber = order.contactNumber || order.Customer?.contactNumber || ""
    }
    group.orderCount += 1
    group.totalAmount += Number(order.totalAmount ?? 0)
    group.orders.push(order)

    if (order.status === "Pending") group.pendingCount += 1
    else if (order.status === "Approved") group.approvedCount += 1
    else if (order.status === "Rejected") group.rejectedCount += 1
    else if (order.status === "Cancelled") group.cancelledCount += 1

    if (order.deliveryOrderStatus === "Delivered") {
      group.deliveredCount += 1
    }

    const dateVal = order.orderDate || order.createdAt || ""
    const dateMs = dateVal ? new Date(dateVal).getTime() || 0 : 0
    const currentLatestMs = group.latestOrderDate ? new Date(group.latestOrderDate).getTime() || 0 : 0
    if (dateVal && dateMs >= currentLatestMs) {
      group.latestOrderDate = dateVal
    }
  })

  return Array.from(map.values())
}

const DEFAULT_CUSTOMER_PAYMENT_METHODS = [
  "Cash on delivery",
  "Bill to bill",
  "7 days credit",
  "14 days credit",
  "One month credit",
  "50% cash on delivery and the balance within 14 days",
]

export default function SalesPage() {
  const [searchTerm, setSearchTerm] = useState("")
  const [searchCustomerId, setSearchCustomerId] = useState("ALL")
  const [searchSalesPersonId, setSearchSalesPersonId] = useState("ALL")
  const [searchRouteId, setSearchRouteId] = useState("ALL")
  const [searchIsTaxInvoice, setSearchIsTaxInvoice] = useState("ALL")
  const [searchPaymentMethod, setSearchPaymentMethod] = useState("ALL")
  const [searchStatus, setSearchStatus] = useState("ALL")
  const [searchDeliveryOrderStatus, setSearchDeliveryOrderStatus] = useState("ALL")
  const [startDate, setStartDate] = useState<Date | undefined>(undefined)
  const [endDate, setEndDate] = useState<Date | undefined>(undefined)
  const [datePreset, setDatePreset] = useState("ALL")

  const handleDatePresetChange = (preset: string) => {
    setDatePreset(preset)
    setCurrentPage(1)
    const now = new Date()
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate())

    if (preset === "TODAY") {
      setStartDate(today)
      setEndDate(today)
    } else if (preset === "YESTERDAY") {
      const yesterday = new Date(today)
      yesterday.setDate(today.getDate() - 1)
      setStartDate(yesterday)
      setEndDate(yesterday)
    } else if (preset === "THIS_WEEK") {
      const day = today.getDay()
      const diffToMon = day === 0 ? -6 : 1 - day
      const startOfWeek = new Date(today)
      startOfWeek.setDate(today.getDate() + diffToMon)
      setStartDate(startOfWeek)
      setEndDate(today)
    } else if (preset === "THIS_MONTH") {
      const startOfMonth = new Date(today.getFullYear(), today.getMonth(), 1)
      setStartDate(startOfMonth)
      setEndDate(today)
    } else if (preset === "ALL") {
      setStartDate(undefined)
      setEndDate(undefined)
    }
  }

  const handleStartDateChange = (d?: Date) => {
    setStartDate(d)
    setDatePreset(d ? "CUSTOM" : (endDate ? "CUSTOM" : "ALL"))
    setCurrentPage(1)
  }

  const handleEndDateChange = (d?: Date) => {
    setEndDate(d)
    setDatePreset(d ? "CUSTOM" : (startDate ? "CUSTOM" : "ALL"))
    setCurrentPage(1)
  }
  const [routes, setRoutes] = useState<Route[]>([])
  const [salesOrders, setSalesOrders] = useState<SalesOrder[]>([])   // current page rows
  const [totalOrders, setTotalOrders] = useState(0)                   // server total count
  const [totalPages, setTotalPages] = useState(1)
  const [summaryData, setSummaryData] = useState({
    totalAmount: 0,
    totalApprovedCount: 0,
    totalApprovedAmount: 0,
    totalPendingCount: 0,
    totalPendingAmount: 0,
    totalDeliveredCount: 0,
    totalDeliveredAmount: 0,
  })
  const [customers, setCustomers] = useState<CustomerWithRoutes[]>([])
  const [availableItems, setAvailableItems] = useState<any[]>([])
  const [selectedCustomer, setSelectedCustomer] = useState<any>(null)
  const [currentLocation, setCurrentLocation] = useState<Location | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState("")
  const [salesPersons, setSalesPersons] = useState<User[]>([])
  const [customerOutstanding, setCustomerOutstanding] = useState<any>(null)
  const [isCheckingLimit, setIsCheckingLimit] = useState(false)
  const [exporting, setExporting] = useState(false)

  // Time slots for delivery scheduling
  const [timeSlots, setTimeSlots] = useState<any[]>([])

  // View mode and customer-wise states
  const [viewMode, setViewMode] = useState<"list" | "customer">("list")
  const [customerWiseOrders, setCustomerWiseOrders] = useState<SalesOrder[]>([])
  const [customerWiseLoading, setCustomerWiseLoading] = useState(false)
  const [expandedCustomers, setExpandedCustomers] = useState<Record<string, boolean>>({})
  const [customerSortBy, setCustomerSortBy] = useState<"orders_desc" | "orders_asc" | "amount_desc" | "name_asc" | "latest">("orders_desc")
  const listRequestIdRef = useRef(0)
  const customerRequestIdRef = useRef(0)

  // Pagination states
  const [currentPage, setCurrentPage] = useState(1)
  const [itemsPerPage, setItemsPerPage] = useState(10)

  // Dialog state
  const [openDialog, setOpenDialog] = useState(false)
  const [viewDialogOpen, setViewDialogOpen] = useState(false)
  const [itemPopoverOpen, setItemPopoverOpen] = useState<number | null>(null)
  const getToday = () => {
    const d = new Date()
    // Use local timezone to get today's date in YYYY-MM-DD format
    const year = d.getFullYear()
    const month = String(d.getMonth() + 1).padStart(2, '0')
    const day = String(d.getDate()).padStart(2, '0')
    const todayString = `${year}-${month}-${day}`
    return todayString
  }
  const [newOrder, setNewOrder] = useState({
    customerId: "",
    routeId: "",
    idSalesPerson: "",
    isDelivery: true,
    orderDate: getToday(),
    deliveryDate: "",
    deliveryAddress: "",
    poNumber: "",
    dispatchDate: "",
    timeSlot: "",
    items: [] as SalesOrderItem[],
    isTaxInvoice: false,
  })

  const [viewOrder, setViewOrder] = useState<SalesOrder | null>(null)
  const [editOrder, setEditOrder] = useState<SalesOrder | null>(null)

  const getActiveFilterParams = () => ({
    search: searchTerm || undefined,
    customerId: searchCustomerId !== "ALL" ? searchCustomerId : undefined,
    salesPersonId: searchSalesPersonId !== "ALL" ? searchSalesPersonId : undefined,
    routeId: searchRouteId !== "ALL" ? searchRouteId : undefined,
    isTaxInvoice: searchIsTaxInvoice !== "ALL" ? searchIsTaxInvoice : undefined,
    paymentMethod: searchPaymentMethod !== "ALL" ? searchPaymentMethod : undefined,
    status: searchStatus !== "ALL" ? searchStatus : undefined,
    deliveryOrderStatus: searchDeliveryOrderStatus !== "ALL" ? searchDeliveryOrderStatus : undefined,
    startDate: startDate ? format(startDate, "yyyy-MM-dd") : undefined,
    endDate: endDate ? format(endDate, "yyyy-MM-dd") : undefined,
  })

  const applySummaryFromResponse = (result: any) => {
    setTotalOrders(result.pagination?.total ?? result.data?.length ?? 0)
    if (result.summary) {
      setSummaryData({
        totalAmount: result.summary.totalAmount || 0,
        totalApprovedCount: result.summary.totalApprovedCount || 0,
        totalApprovedAmount: result.summary.totalApprovedAmount || 0,
        totalPendingCount: result.summary.totalPendingCount || 0,
        totalPendingAmount: result.summary.totalPendingAmount || 0,
        totalDeliveredCount: result.summary.totalDeliveredCount || 0,
        totalDeliveredAmount: result.summary.totalDeliveredAmount || 0,
      })
    }
  }

  // ── Server-side paginated fetch (for All Orders view) ────────────────────
  const fetchPaginatedOrders = async () => {
    const reqId = ++listRequestIdRef.current
    setLoading(true)
    setError("")
    try {
      const result = await salesOrdersApi.getAll({
        page: currentPage,
        limit: itemsPerPage,
        ...getActiveFilterParams(),
      })
      if (reqId !== listRequestIdRef.current) return
      setSalesOrders(result.data)
      setTotalPages(result.pagination.totalPages)
      applySummaryFromResponse(result)
    } catch (err: any) {
      if (reqId !== listRequestIdRef.current) return
      setError(err.message || "Failed to load orders")
    } finally {
      if (reqId === listRequestIdRef.current) {
        setLoading(false)
      }
    }
  }

  // ── Full filtered fetch (for Customer-Wise grouped view) ─────────────────
  const fetchCustomerWiseOrders = async () => {
    const reqId = ++customerRequestIdRef.current
    setCustomerWiseLoading(true)
    setError("")
    try {
      const result = await salesOrdersApi.getAll({
        ...getActiveFilterParams(),
      })
      if (reqId !== customerRequestIdRef.current) return
      setCustomerWiseOrders(result.data)
      applySummaryFromResponse(result)
    } catch (err: any) {
      if (reqId !== customerRequestIdRef.current) return
      setError(err.message || "Failed to load customer-wise orders")
    } finally {
      if (reqId === customerRequestIdRef.current) {
        setCustomerWiseLoading(false)
      }
    }
  }

  const fetchOrders = async () => {
    if (viewMode === "customer") {
      await fetchCustomerWiseOrders()
    } else {
      await fetchPaginatedOrders()
    }
  }

  useEffect(() => {
    fetchOrders()
  }, [viewMode, currentPage, itemsPerPage, searchTerm, searchCustomerId, searchSalesPersonId, searchRouteId, searchIsTaxInvoice, searchPaymentMethod, searchStatus, searchDeliveryOrderStatus, startDate, endDate])

  const paymentMethodOptions = useMemo(() => {
    const seen = new Set<string>(DEFAULT_CUSTOMER_PAYMENT_METHODS)
    customers.forEach((c) => {
      const pm = (c.paymentMethod || "").trim()
      if (pm) seen.add(pm)
    })
    return Array.from(seen)
  }, [customers])

  const customerGroups = useMemo(() => {
    const groups = groupOrdersByCustomer(customerWiseOrders)
    return groups.sort((a, b) => {
      switch (customerSortBy) {
        case "orders_asc":
          return a.orderCount - b.orderCount || a.customerName.localeCompare(b.customerName)
        case "amount_desc":
          return b.totalAmount - a.totalAmount || b.orderCount - a.orderCount
        case "name_asc":
          return a.customerName.localeCompare(b.customerName)
        case "latest": {
          const tA = a.latestOrderDate ? new Date(a.latestOrderDate).getTime() || 0 : 0
          const tB = b.latestOrderDate ? new Date(b.latestOrderDate).getTime() || 0 : 0
          return tB - tA || b.orderCount - a.orderCount
        }
        case "orders_desc":
        default:
          return b.orderCount - a.orderCount || b.totalAmount - a.totalAmount || a.customerName.localeCompare(b.customerName)
      }
    })
  }, [customerWiseOrders, customerSortBy])

  const customerWiseTotals = useMemo(() => {
    return customerGroups.reduce(
      (acc, g) => {
        acc.orderCount += g.orderCount
        acc.pendingCount += g.pendingCount
        acc.approvedCount += g.approvedCount
        acc.deliveredCount += g.deliveredCount
        acc.cancelledRejectedCount += g.cancelledCount + g.rejectedCount
        acc.totalAmount += g.totalAmount
        return acc
      },
      {
        orderCount: 0,
        pendingCount: 0,
        approvedCount: 0,
        deliveredCount: 0,
        cancelledRejectedCount: 0,
        totalAmount: 0,
      }
    )
  }, [customerGroups])

  const toggleCustomerExpanded = (key: string) => {
    setExpandedCustomers((prev) => ({ ...prev, [key]: !prev[key] }))
  }

  const allCustomersExpanded =
    customerGroups.length > 0 && customerGroups.every((g) => Boolean(expandedCustomers[g.key]))

  const toggleExpandAllCustomers = () => {
    if (allCustomersExpanded) {
      setExpandedCustomers({})
    } else {
      const next: Record<string, boolean> = {}
      customerGroups.forEach((g) => {
        next[g.key] = true
      })
      setExpandedCustomers(next)
    }
  }

  // Fetch routes list for filter
  useEffect(() => {
    routesApi.getAll<Route>()
      .then((data: any) => {
        setRoutes(Array.isArray(data) ? data : data?.data || [])
      })
      .catch((err: any) => {
        console.error("Failed to load routes:", err)
        setRoutes([])
      })
  }, [])

  // Fetch customers for order dialog
  useEffect(() => {
    customersApi.getAll()
      .then((data: any[]) => setCustomers(data as CustomerWithRoutes[]))
      .catch((err: any) => console.error("Failed to load customers:", err))
  }, [])

  // Fetch current location to get tax rate
  useEffect(() => {
    locationsApi.getAll()
      .then((locations: Location[]) => {
        // Get the first active location or the first location
        const location = locations.find(l => l.isActive) || locations[0]
        setCurrentLocation(location || null)
      })
      .catch((err: any) => console.error("Failed to load location:", err))
  }, [])

  // Fetch sales persons list
  useEffect(() => {
    usersApi.getSalesPersons()
      .then((data) => {
        setSalesPersons(data || [])
      })
      .catch((err) => {
        console.error("Failed to load sales persons:", err)
        setSalesPersons([])
      })
  }, [])

  // Fetch available items when customer changes
  useEffect(() => {
    if (newOrder.customerId) {
      const customer = customers.find((c: CustomerWithRoutes) => String(c.id) === newOrder.customerId)

      // Fetch both category discounts AND outstanding balance
      setIsCheckingLimit(true)
      Promise.all([
        customersApi.getCategoryDiscounts(Number(newOrder.customerId)),
        accountingReportsApi.getCustomerOutstanding({ customerId: newOrder.customerId })
      ])
        .then(([discounts, outstandingData]) => {
          const outstanding = outstandingData.customerOutstanding?.[0] || null
          setSelectedCustomer(customer ? { ...customer, CategoryDiscounts: discounts } : null)
          setCustomerOutstanding(outstanding)
        })
        .catch(err => {
          console.error("Failed to load customer details:", err)
          setSelectedCustomer(customer || null)
        })
        .finally(() => setIsCheckingLimit(false))

      const locationId = localStorage.getItem("selectedLocationId") || 1

      // Helper to check if item is a finished good (not raw material and allowed for direct sale)
      const isFinishedItem = (item: any) => {
        if (!item) return false;
        if (item.isProductionRawMaterial) return false;
        if (item.doNotAllowDirectSale) return false;
        return true;
      };

      // Get customer-specific items, default finished items, and stock data
      Promise.all([
        salesOrdersApi.getItemsByCustomer(Number(newOrder.customerId), Number(locationId) || 1),
        itemsApi.getFinishedGoods(),
        stockApi.getAll({ locationId: Number(locationId) || 1 }).catch(() => ({ success: false, data: [] }))
      ])
        .then(([customerItems, defaultItems, stockResponse]) => {
          const customerItemsData = (customerItems?.data || []).filter((ci: any) => isFinishedItem(ci.item));
          const rawDefaultItems = Array.isArray(defaultItems) ? defaultItems : (defaultItems as any)?.data || [];
          const defaultItemsData = rawDefaultItems.filter((di: any) => isFinishedItem(di));

          // Map store stock (excluding lorry stock and unassigned rows)
          const rawStockData = stockResponse?.success && Array.isArray(stockResponse?.data)
            ? stockResponse.data
            : Array.isArray(stockResponse) ? stockResponse : [];
          const storeStockMap: Record<number, number> = {};
          rawStockData.forEach((s: any) => {
            if (s.storeId !== null && !s.lorryId) {
              const itemId = Number(s.itemId);
              if (itemId) {
                storeStockMap[itemId] = (storeStockMap[itemId] || 0) + Number(s.availableQty || 0);
              }
            }
          });

          // Helper to normalize availability from default item payloads and storeStockMap
          const normalizeAvailability = (di: any) => {
            const itemId = di.id || di.itemId;
            const storeQty = storeStockMap[itemId];
            const stockQty = storeQty !== undefined ? storeQty : (di.availability?.totalAvailableQuantity ?? di.qty ?? di.item?.qty ?? 0);
            const finalQty = Math.max(0, Number(stockQty) || 0);

            return {
              totalAvailableQuantity: finalQty,
              totalWeight: di.availability?.totalWeight ?? di.totalWeight ?? 0,
              totalStockRecords: di.availability?.totalStockRecords ?? (storeQty !== undefined ? 1 : 0),
              hasStock: finalQty > 0,
              allowsNegativeStock: !!(di.availability?.allowsNegativeStock || di.allowsMinus)
            };
          };

          // Override customer-specific items availability with true store stock
          const updatedCustomerItems = customerItemsData.map((ci: any) => {
            const itemId = ci.item?.id;
            const storeQty = storeStockMap[itemId];
            const currentQty = storeQty !== undefined ? storeQty : (ci.availability?.totalAvailableQuantity || 0);
            const finalQty = Math.max(0, Number(currentQty) || 0);
            return {
              ...ci,
              availability: {
                ...(ci.availability || {}),
                totalAvailableQuantity: finalQty,
                hasStock: finalQty > 0
              }
            };
          });

          if (updatedCustomerItems.length > 0) {
            // Create a Set of item IDs that the customer already has specific settings for
            const customerItemIds = new Set(updatedCustomerItems.map((ci: any) => ci.item.id));

            // Format default items to match the customer-items structure expected by the UI
            const defaultItemsToAdd = defaultItemsData
              .filter((di: any) => !customerItemIds.has(di.id))
              .map((di: any) => ({
                item: {
                  id: di.id,
                  name: di.name,
                  barcode: di.barcode,
                  sku: di.sku,
                  unit: di.unit,
                  weight: di.weight,
                  sellingPrice: di.sellingPrice,
                  Category: di.Category,
                  isTaxInclusive: di.isTaxInclusive,
                  isFreeIssue: di.isFreeIssue,
                  freeIssuePerCount: di.freeIssuePerCount,
                  freeIssueCount: di.freeIssueCount
                },
                availability: normalizeAvailability(di),
                customerItemCode: {
                  code: di.sku || 'N/A' // Prefer SKU
                }
              }));

            // Combine customer-specific items with remaining default items
            setAvailableItems([...updatedCustomerItems, ...defaultItemsToAdd]);
            console.log("Loaded items:", updatedCustomerItems.length, "customer-specific and", defaultItemsToAdd.length, "default items");
          } else {
            // If no customer-specific items, use all default items with their default codes and availability
            const itemsWithDefaultCodes = defaultItemsData.map((di: any) => ({
              item: {
                id: di.id,
                name: di.name,
                barcode: di.barcode,
                sku: di.sku,
                unit: di.unit,
                weight: di.weight,
                sellingPrice: di.sellingPrice,
                Category: di.Category,
                isTaxInclusive: di.isTaxInclusive,
                isFreeIssue: di.isFreeIssue,
                freeIssuePerCount: di.freeIssuePerCount,
                freeIssueCount: di.freeIssueCount
              },
              availability: normalizeAvailability(di),
              customerItemCode: {
                code: di.sku || 'N/A' // Prefer SKU
              }
            }));
            setAvailableItems(itemsWithDefaultCodes);
            console.log("No customer-specific items found, using", itemsWithDefaultCodes.length, "default items");
          }
        })
        .catch((err: Error) => {
          console.error("Failed to load items:", err)
          // On error, try to fetch default items as fallback
          Promise.all([
            itemsApi.getFinishedGoods(),
            stockApi.getAll({ locationId: Number(locationId) || 1 }).catch(() => ({ success: false, data: [] }))
          ])
            .then(([defaultItems, stockResponse]) => {
              const rawDefaultItems = Array.isArray(defaultItems) ? defaultItems : (defaultItems as any)?.data || [];
              const defaultItemsData = rawDefaultItems.filter((di: any) => isFinishedItem(di));
              const rawStockData = stockResponse?.success && Array.isArray(stockResponse?.data)
                ? stockResponse.data
                : Array.isArray(stockResponse) ? stockResponse : [];
              const storeStockMap: Record<number, number> = {};
              rawStockData.forEach((s: any) => {
                if (s.storeId !== null && !s.lorryId) {
                  const itemId = Number(s.itemId);
                  if (itemId) {
                    storeStockMap[itemId] = (storeStockMap[itemId] || 0) + Number(s.availableQty || 0);
                  }
                }
              });

              const defaultItemsWithCodes = defaultItemsData.map((di: any) => {
                const storeQty = storeStockMap[di.id];
                const finalQty = storeQty !== undefined ? storeQty : 0;
                return {
                  item: {
                    id: di.id,
                    name: di.name,
                    barcode: di.barcode,
                    sku: di.sku,
                    unit: di.unit,
                    weight: di.weight,
                    sellingPrice: di.sellingPrice,
                    Category: di.Category,
                    isTaxInclusive: di.isTaxInclusive
                  },
                  availability: {
                    totalAvailableQuantity: finalQty,
                    totalWeight: di.weight || 0,
                    totalStockRecords: storeQty !== undefined ? 1 : 0,
                    hasStock: finalQty > 0,
                    allowsNegativeStock: false
                  },
                  customerItemCode: {
                    code: di.sku || 'N/A'
                  }
                };
              });
              setAvailableItems(defaultItemsWithCodes);
              console.log("Loaded", defaultItemsWithCodes.length, "default items as fallback");
            })
            .catch((fallbackErr: Error) => {
              console.error("Failed to load default items:", fallbackErr)
              setAvailableItems([])
            })
        })
    } else {
      setAvailableItems([])
      setSelectedCustomer(null)
    }
  }, [newOrder.customerId, customers])

  // Clear items when customer changes
  useEffect(() => {
    setNewOrder((prev) => ({ ...prev, items: [], deliveryDate: "", dispatchDate: "", timeSlot: "" }))
    setCustomerOutstanding(null)
    setError("")
  }, [newOrder.customerId])

  // Helper function to get valid delivery dates based on customer's route days
  const getValidDeliveryDates = (customerId: string) => {
    if (!customerId) return []

    const customer = customers.find(c => String(c.id) === customerId)

    if (customer?.type !== "Supermarket" || !newOrder.isDelivery) {
      // Non-Supermarket customers can select any date starting from today
      const validDates = []
      const today = new Date()
      today.setHours(0, 0, 0, 0)

      // Get next 30 days as valid delivery dates for non-supermarket customers
      for (let i = 0; i <= 30; i++) {
        const date = new Date(today)
        date.setDate(date.getDate() + i)

        const dayName = date.toLocaleDateString('en-US', { weekday: 'long' })

        // Use local timezone to format date as YYYY-MM-DD
        const year = date.getFullYear()
        const month = String(date.getMonth() + 1).padStart(2, '0')
        const day = String(date.getDate()).padStart(2, '0')
        const dateString = `${year}-${month}-${day}`

        validDates.push({
          date: dateString,
          dayName,
          formatted: date.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })
        })
      }

      return validDates
    }

    // Supermarket logic - use route-based delivery dates
    if (!customer?.routes || customer.routes.length === 0) return []

    const route = customer.routes[0] // Get first route
    if (!route?.days || route.days.length === 0) return []

    const validDates = []
    const today = new Date()
    today.setHours(0, 0, 0, 0)

    // First check if today is a valid delivery day
    const todayDayName = today.toLocaleDateString('en-US', { weekday: 'long' })
    if (route.days.includes(todayDayName)) {
      const year = today.getFullYear()
      const month = String(today.getMonth() + 1).padStart(2, '0')
      const day = String(today.getDate()).padStart(2, '0')
      const dateString = `${year}-${month}-${day}`
      validDates.push({
        date: dateString,
        dayName: todayDayName,
        formatted: today.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })
      })
    }

    // Get next 60 days to find valid delivery dates
    for (let i = 1; i <= 60; i++) {
      const date = new Date(today)
      date.setDate(date.getDate() + i)

      const dayName = date.toLocaleDateString('en-US', { weekday: 'long' })

      if (route.days.includes(dayName)) {
        // Use local timezone to format date as YYYY-MM-DD
        const year = date.getFullYear()
        const month = String(date.getMonth() + 1).padStart(2, '0')
        const day = String(date.getDate()).padStart(2, '0')
        const dateString = `${year}-${month}-${day}`

        validDates.push({
          date: dateString,
          dayName,
          formatted: date.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })
        })
      }
    }

    return validDates
  }

  const isFilterActive = Boolean(
    searchTerm ||
    searchCustomerId !== "ALL" ||
    searchSalesPersonId !== "ALL" ||
    searchRouteId !== "ALL" ||
    searchIsTaxInvoice !== "ALL" ||
    searchPaymentMethod !== "ALL" ||
    searchStatus !== "ALL" ||
    searchDeliveryOrderStatus !== "ALL" ||
    startDate ||
    endDate ||
    datePreset !== "ALL"
  )

  const clearFilters = () => {
    setSearchTerm("")
    setSearchCustomerId("ALL")
    setSearchSalesPersonId("ALL")
    setSearchRouteId("ALL")
    setSearchIsTaxInvoice("ALL")
    setSearchPaymentMethod("ALL")
    setSearchStatus("ALL")
    setSearchDeliveryOrderStatus("ALL")
    setDatePreset("ALL")
    setStartDate(undefined)
    setEndDate(undefined)
    setCurrentPage(1)
  }

  const getTotalPages = () => totalPages

  const handlePageChange = (page: number) => {
    setCurrentPage(page)
  }

  const handleItemsPerPageChange = (value: string) => {
    setItemsPerPage(parseInt(value))
    setCurrentPage(1)
  }

  // Results Summary Component
  const ResultsSummary = () => {
    const startIndex = totalOrders === 0 ? 0 : (currentPage - 1) * itemsPerPage + 1
    const endIndex = Math.min(currentPage * itemsPerPage, totalOrders)

    return (
      <div className="flex items-center justify-between text-[11px] text-muted-foreground px-3 py-1.5 border-t bg-slate-50/40">
        <span>
          Showing {startIndex}-{endIndex} of {totalOrders} orders
        </span>
        {isFilterActive && (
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
    const total = getTotalPages()
    if (total <= 1) return null

    const getVisiblePages = () => {
      const delta = 2
      const range = []
      const rangeWithDots = []

      for (let i = Math.max(2, currentPage - delta); i <= Math.min(total - 1, currentPage + delta); i++) {
        range.push(i)
      }

      if (currentPage - delta > 2) {
        rangeWithDots.push(1, '...')
      } else {
        rangeWithDots.push(1)
      }

      rangeWithDots.push(...range)

      if (currentPage + delta < total - 1) {
        rangeWithDots.push('...', total)
      } else {
        rangeWithDots.push(total)
      }

      return rangeWithDots
    }

    return (
      <div className="flex items-center justify-between px-3 py-2 border-t text-xs">
        <div className="flex items-center gap-1.5">
          <span className="text-[11px] text-muted-foreground">Show</span>
          <Select value={itemsPerPage.toString()} onValueChange={handleItemsPerPageChange}>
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
            disabled={currentPage === total}
            className="h-7 w-7 p-0 text-xs"
          >
            {'>'}
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={() => handlePageChange(total)}
            disabled={currentPage === total}
            className="h-7 w-7 p-0 text-xs"
          >
            {'>>'}
          </Button>
        </div>
      </div>
    )
  }

  // Create new sales order
  const handleCreateOrder = async () => {
    // Validate required fields
    if (!newOrder.customerId) {
      setError("Please select a customer.")
      return
    }
    if (!newOrder.orderDate || !newOrder.deliveryDate || !newOrder.deliveryAddress) {
      setError("Please fill all required fields.")
      return
    }
    if (newOrder.items.length === 0) {
      setError("Please add at least one item to the order.")
      return
    }
    // Validate Credit Limit
    if (customerOutstanding?.creditExceeded) {
      const errorMsg = `Cannot create order: Customer '${customerOutstanding.customerName}' has exceeded their credit limit of LKR ${parseFloat(customerOutstanding.creditLimit).toLocaleString()}. Current Outstanding: LKR ${parseFloat(customerOutstanding.totalOutstanding).toLocaleString()}`
      setError(errorMsg)
      toastr.error("Credit Limit Exceeded")
      return
    }
    // Validate dispatchDate for delivery orders
    if (newOrder.isDelivery && !newOrder.dispatchDate) {
      setError("Please select a dispatch date for delivery orders.")
      return
    }
    // Validate each item
    for (const item of newOrder.items) {
      if (!item.itemId || !item.qty || item.qty < 1) {
        setError("Please fill all required fields in Order Items.")
        return
      }
    }
    // Calculate totalAmount and taxAmount using helper function
    let totalAmount = 0;
    let totalTaxAmount = 0;
    const effectiveTaxRatePct = currentLocation && parseFloat(currentLocation.taxRate) > 0
      ? parseFloat(currentLocation.taxRate)
      : 18;
    const taxRateValue = effectiveTaxRatePct / 100;

    const itemsWithTax = newOrder.items.map(item => {
      const selectedItem = availableItems.find(ai => ai.item.id === item.itemId)
      const sellingPrice = selectedItem?.item?.sellingPrice || 0
      const isTaxItem = item.isTaxItem || selectedItem?.item?.isTaxInclusive || false

      // Calculate item totals using helper function
      const itemTotals = calculateItemTotals(
        item.qty,
        sellingPrice,
        item.discount || 0,
        isTaxItem,
        newOrder.isTaxInvoice,
        taxRateValue
      )

      // Calculate tax for this item (use total which already includes qty)
      const taxForItem = Number(itemTotals.total) * Number(taxRateValue)

      totalAmount += Number(itemTotals.total)
      totalTaxAmount += Number(taxForItem)

      return {
        itemId: item.itemId,
        code: selectedItem?.customerItemCode?.code || selectedItem?.item?.sku || 'N/A',
        qty: item.qty,
        price: sellingPrice,
        discount: item.discount || 0,
        isTaxItem: isTaxItem,
        freeIssueQty: calculateFreeIssueQty(selectedItem, item.qty),
        taxAmount: Number(taxForItem),
        discountedAmount: Number(itemTotals.afterDiscount), // ??? why this use afterDiscount ? 
        excludingTaxAmount: Number(itemTotals.excludingTaxAmount),
        total: Number(itemTotals.total),
      }
    })

    setLoading(true)
    setError("")
    try {
      const createdOrder = await toastr.promise(
        salesOrdersApi.create({
          isAlreadyApproved: false,
          orderNumber: "", // Let backend generate order number
          customerId: Number(newOrder.customerId),
          routeId: Number(newOrder.routeId),
          idSalesPerson: Number(newOrder.idSalesPerson) || 0,
          isDelivery: newOrder.isDelivery,
          orderDate: newOrder.orderDate,
          deliveryDate: newOrder.deliveryDate,
          dispatchDate: newOrder.isDelivery ? newOrder.dispatchDate : newOrder.deliveryDate,
          deliveryAddress: newOrder.deliveryAddress,
          poNumber: newOrder.poNumber,
          timeSlot: newOrder.timeSlot,
          items: itemsWithTax,
          totalWeight: 0,
          isTaxInvoice: newOrder.isTaxInvoice,
          taxRate: newOrder.isTaxInvoice ? effectiveTaxRatePct : 0,
          taxAmount: Number(totalTaxAmount),
          subTotal: Number(totalAmount),
          totalAmount: Number(totalAmount + totalTaxAmount),
        }),
        {
          loading: "Creating new sales order...",
          success: "Sales order created successfully!",
          error: "Failed to create sales order"
        }
      )
      setOpenDialog(false)
      // Reload orders
      await fetchOrders()
    } catch (err: any) {
      setError(err.message || "Failed to create order")
    } finally {
      setLoading(false)
    }
  }

  // Edit order handler
  const handleEditOrder = async () => {
    if (!editOrder) return
    // Calculate totalWeight, totalAmount and tax amounts
    let totalWeight = 0;
    let totalAmount = 0;
    let totalTaxAmount = 0;
    const effectiveTaxRatePct = editOrder.taxRate && Number(editOrder.taxRate.toString()) > 0
      ? Number(editOrder.taxRate.toString())
      : (currentLocation && parseFloat(currentLocation.taxRate) > 0 ? parseFloat(currentLocation.taxRate) : 18);
    const taxRate = effectiveTaxRatePct / 100;

    const updatedItems = editOrder.items.map(item => {
      const unitWeight = item?.item?.weight || item?.Item?.weight || 1;
      const isTaxItem = item.isTaxItem || item.item?.isTaxInclusive || item.Item?.isTaxInclusive || false;

      // Calculate item totals using helper function
      const itemTotals = calculateItemTotals(
        item.qty,
        item.price,
        item.discount || 0,
        isTaxItem,
        editOrder.isTaxInvoice || false,
        taxRate
      )

      // Calculate tax for this item (use total which already includes qty)
      const taxForItem = itemTotals.total * taxRate;

      totalWeight += item.qty * unitWeight;
      totalAmount += Number(itemTotals.total);
      totalTaxAmount += Number(taxForItem);

      return {
        itemId: item.itemId,
        code: item?.customerItemCode?.code || item?.item?.sku || item?.Item?.sku || "",
        qty: item.qty,
        price: item.price,
        isTaxItem: isTaxItem,
        freeIssueQty: calculateFreeIssueQty(item, item.qty),
        discount: item.discount || 0,
        taxAmount: Number(taxForItem),
        discountedAmount: Number(itemTotals.afterDiscount),
        excludingTaxAmount: Number(itemTotals.excludingTaxAmount),
        total: Number(itemTotals.total)
      };
    });

    setLoading(true)
    setError("")
    try {
      await toastr.promise(
        salesOrdersApi.update(editOrder.id!, {
          orderNumber: editOrder.orderNumber,
          customerId: editOrder.customerId,
          idSalesPerson: editOrder.idSalesPerson,
          routeId: editOrder.routeId,
          isDelivery: editOrder.isDelivery,
          orderDate: editOrder.orderDate,
          deliveryDate: editOrder.deliveryDate,
          dispatchDate: editOrder.dispatchDate,
          timeSlot: editOrder.timeSlot,
          deliveryAddress: editOrder.deliveryAddress,
          poNumber: editOrder.poNumber,
          items: updatedItems,
          totalWeight,
          isTaxInvoice: editOrder.isTaxInvoice || false,
          taxRate: editOrder.isTaxInvoice ? effectiveTaxRatePct : 0,
          taxAmount: Number(totalTaxAmount),
          subTotal: Number(totalAmount),
          totalAmount: Number(totalAmount + totalTaxAmount),
        }),
        {
          loading: `Updating ${editOrder.orderNumber}...`,
          success: `${editOrder.orderNumber} updated successfully!`,
          error: `Failed to update ${editOrder.orderNumber}`
        }
      )

      setEditOrder(null)
      await fetchOrders()
    } catch (err: any) {
      setError(err.message || "Failed to update order")
    } finally {
      setLoading(false)
    }
  }

  const findOrderById = (orderId: number) =>
    salesOrders.find(o => o.id === orderId) || customerWiseOrders.find(o => o.id === orderId)

  // Delete order handler
  const handleDeleteOrder = async (orderId: number) => {
    const orderToDelete = findOrderById(orderId)
    const orderNumber = orderToDelete?.orderNumber || `Order #${orderId}`

    setLoading(true)
    setError("")

    try {
      await toastr.promise(
        salesOrdersApi.remove(orderId),
        {
          loading: `Deleting ${orderNumber}...`,
          success: `${orderNumber} deleted successfully!`,
          error: `Failed to delete ${orderNumber}`
        }
      )
      await fetchOrders()
    } catch (err: any) {
      setError(err.message || "Failed to delete order")
    } finally {
      setLoading(false)
    }
  }

  // Approve/Reject order handler
  const handleApproveRejectOrder = async (orderId: number, status: "Approved" | "Rejected") => {
    const orderToUpdate = findOrderById(orderId)
    const orderNumber = orderToUpdate?.orderNumber || `Order #${orderId}`

    setLoading(true)
    setError("")

    try {
      await toastr.promise(
        salesOrdersApi.approveReject(orderId, status),
        {
          loading: `${status === "Approved" ? "Approving" : "Rejecting"} ${orderNumber}...`,
          success: `${orderNumber} ${status.toLowerCase()} successfully!`,
          error: `Failed to ${status.toLowerCase()} ${orderNumber}`
        }
      )
      setViewOrder(null)
      await fetchOrders()
    } catch (err: any) {
      setError(err.message || `Failed to ${status.toLowerCase()} order`)
    } finally {
      setLoading(false)
    }
  }

  const handleCancelOrder = async (orderId: number) => {
    const orderToUpdate = findOrderById(orderId)
    const orderNumber = orderToUpdate?.orderNumber || `Order #${orderId}`

    setLoading(true)
    setError("")

    try {
      await salesOrdersApi.cancel(orderId)
      toastr.success(`${orderNumber} cancelled successfully!`)
      setViewOrder(null)
      await fetchOrders()
    } catch (err: any) {
      const errorMessage = err?.error || err?.message || "Failed to cancel order"
      setError(errorMessage)
      toastr.error(errorMessage)
    } finally {
      setLoading(false)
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
      case "Cancelled":
        return <Badge variant="destructive" className={base}>Cancelled</Badge>
      default:
        return <Badge variant="outline" className={base}>{status}</Badge>
    }
  }

  const getStatusIcon = (status: string) => {
    switch (status) {
      case "Pending":
        return <CircleDot className="h-4 w-4 text-gray-500" />
      case "Approved":
        return <CheckCircle className="h-4 w-4 text-green-500" />
      case "Dispatched":
        return <Send className="h-4 w-4 text-indigo-500" />
      case "Scheduled":
        return <Clock className="h-4 w-4 text-blue-500" />
      case "In Transit":
        return <Truck className="h-4 w-4 text-yellow-500" />
      case "Finalized":
        return <CheckCircle2 className="h-4 w-4 text-purple-500" />
      case "Delivered":
        return <Package className="h-4 w-4 text-green-600" />
      case "Failed":
        return <AlertTriangle className="h-4 w-4 text-red-500" />
      default:
        return <HourglassIcon className="h-4 w-4 text-gray-400" />
    }
  }

  const getPaymentStatusBadge = (status: string) => {
    switch (status) {
      case "Paid":
        return (
          <Badge variant="default" className="bg-green-600">
            Paid
          </Badge>
        )
      case "Pending":
        return <Badge variant="secondary">Pending</Badge>
      case "Overdue":
        return <Badge variant="destructive">Overdue</Badge>
      default:
        return <Badge variant="outline">{status}</Badge>
    }
  }

  // Helper to format dates
  const formatDate = (dateStr: string) => {
    if (!dateStr) return "-"
    try {
      return format(new Date(dateStr), "yyyy-MM-dd")
    } catch {
      return dateStr
    }
  }

  // Calculate month-over-month sales growth
  const calculateMonthOverMonthGrowth = () => {
    const now = new Date()
    const currentMonth = now.getMonth()
    const currentYear = now.getFullYear()

    // Get first day of current month
    const currentMonthStart = new Date(currentYear, currentMonth, 1)
    // Get first day of next month (end of current month)
    const currentMonthEnd = new Date(currentYear, currentMonth + 1, 1)

    // Get first day of previous month
    const previousMonthStart = new Date(currentYear, currentMonth - 1, 1)
    // Get first day of current month (end of previous month)
    const previousMonthEnd = new Date(currentYear, currentMonth, 1)

    // Calculate current month sales
    const currentMonthSales = salesOrders
      .filter(order => {
        const orderDate = new Date(order.orderDate)
        return orderDate >= currentMonthStart && orderDate < currentMonthEnd
      })
      .reduce((sum, order) => sum + (order.totalAmount ?? 0), 0)

    // Calculate previous month sales
    const previousMonthSales = salesOrders
      .filter(order => {
        const orderDate = new Date(order.orderDate)
        return orderDate >= previousMonthStart && orderDate < previousMonthEnd
      })
      .reduce((sum, order) => sum + (order.totalAmount ?? 0), 0)

    // Calculate percentage change
    if (previousMonthSales === 0) {
      return currentMonthSales > 0 ? "New sales this month!" : "No data"
    }

    const percentageChange = ((currentMonthSales - previousMonthSales) / previousMonthSales) * 100
    const sign = percentageChange >= 0 ? "+" : ""

    return `${sign}${percentageChange.toFixed(1)}% from last month`
  }

  // Ensure all logic is above this line and no stray code before return
  const renderOrderDeliveryBadges = (order: SalesOrder) => {
    const routeName = order.Route?.routeName || routes.find(r => String(r.id) === String(order.routeId))?.routeName
    return (
      <div className="flex items-center gap-1 flex-wrap">
        <span className={`px-1 py-0 rounded text-[10px] font-medium leading-4 ${order.isDelivery
          ? 'bg-green-100 text-green-700'
          : 'bg-blue-100 text-blue-700'
          }`}>
          {order.isDelivery ? 'Delivery' : 'Pickup'}
        </span>
        {routeName && (
          <span className="px-1 py-0 rounded text-[10px] font-medium leading-4 bg-purple-100 text-purple-700">
            {routeName}
          </span>
        )}
      </div>
    )
  }

  const getOrderPaymentMethod = (order: SalesOrder) => {
    const customerObj = customers.find(c => String(c.id) === String(order.customerId))
    return (
      order.customerPaymentMethod ||
      order.Customer?.paymentMethod ||
      customerObj?.paymentMethod ||
      "Unspecified"
    )
  }

  const renderPaymentTypeBadges = (order: SalesOrder) => {
    const pm = getOrderPaymentMethod(order)
    const lower = pm.toLowerCase()
    const colorClass = lower === "unspecified"
      ? "text-muted-foreground border-slate-200 bg-slate-50 font-normal"
      : lower === "cash on delivery"
        ? "bg-emerald-50 text-emerald-700 border-emerald-200 font-medium"
        : lower.includes("bill to bill")
          ? "bg-blue-50 text-blue-700 border-blue-200 font-medium"
          : lower.includes("50%")
            ? "bg-purple-50 text-purple-700 border-purple-200 font-medium"
            : "bg-amber-50 text-amber-700 border-amber-200 font-medium"

    return (
      <Badge
        variant="outline"
        className={cn("text-[10px] px-1.5 py-0 h-5 max-w-[140px] truncate", colorClass)}
        title={pm}
      >
        {pm}
      </Badge>
    )
  }

  const renderOrderActions = (order: SalesOrder) => (
    <div className="flex items-center gap-1">
      <Button className="h-6 w-6 p-0" variant="outline" size="sm" onClick={() => setViewOrder(order)} title="View order">
        <Eye className="h-3.5 w-3.5 text-blue-700" />
      </Button>

      {(order.status === "Pending" || order.status === "Processing") && (
        <Button className="h-6 w-6 p-0" variant="outline" size="sm" onClick={() => setEditOrder(order)} title="Edit order">
          <Edit className="h-3.5 w-3.5" />
        </Button>
      )}
      {(order.status === "Pending" || order.status === "Processing" || order.status === "Cancelled") && (
        <AlertDialog>
          <AlertDialogTrigger asChild>
            <Button variant="outline" size="sm" className="h-6 w-6 p-0 hover:bg-red-50 hover:border-red-200" title="Delete order">
              <Trash2 className="h-3.5 w-3.5 text-red-600" />
            </Button>
          </AlertDialogTrigger>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle className="text-red-600">Delete Sales Order</AlertDialogTitle>
              <AlertDialogDescription>
                Are you sure you want to delete <strong>{order.orderNumber}</strong>?
                <br />
                <br />
                {order.status === "Processing" && (
                  <div className="text-orange-600 font-medium mb-2">
                    ⚠️ Warning: This order is currently being processed.
                  </div>
                )}
                This action cannot be undone and will permanently remove:
                <ul className="list-disc list-inside mt-2 space-y-1">
                  <li>Order details and items</li>
                  <li>Customer delivery information</li>
                  <li>All associated order data</li>
                </ul>
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>Cancel</AlertDialogCancel>
              <AlertDialogAction
                onClick={() => handleDeleteOrder(order.id)}
                className="bg-red-600 hover:bg-red-700 focus:ring-red-500"
                disabled={loading}
              >
                {loading ? "Deleting..." : "Delete Order"}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      )}
    </div>
  )

  // ── Export filtered sales orders to Excel ───────────────────────────────
  const exportSalesOrdersExcel = async () => {
    try {
      setExporting(true)
      // Fetch all filtered rows (no limit)
      const result = await salesOrdersApi.getAll({
        ...getActiveFilterParams(),
      })
      const orders = result.data

      const now = new Date()
      const dateStr = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}`

      const wb = XLSX.utils.book_new()

      // ── Sheet 1: Orders Summary ──────────────────────────────────────────
      const summaryHeader = [
        "Order #", "Invoice Type", "Customer", "Customer Address", "Contact Number", "Route", "Type", "Payment Method", "Delivery?",
        "Order Date", "Delivery Date", "Dispatch Date",
        "Sales Person", "PO Number",
        "Total Items", "Total Qty",
        "Sub Total (LKR)", "Tax Amount (LKR)", "Total Amount (LKR)",
        "SO Status", "DO Status",
      ]
      const summaryRows: any[][] = [summaryHeader]
      orders.forEach((o) => {
        const customerObj = customers.find(c => String(c.id) === String(o.customerId))
        const customerAddress = o.deliveryAddress || customerObj?.address || o.Customer?.address || ""
        const contactNumber = o.contactNumber || customerObj?.contactNumber || o.Customer?.contactNumber || ""
        const routeName = o.Route?.routeName || routes.find(r => String(r.id) === String(o.routeId))?.routeName || ""
        const items = (o.items as any[]) || []
        const totalItemsCount = items.length
        const totalOrderQty = items.reduce((sum: number, it: any) => {
          const bQty = Number(it.qty ?? 0)
          const fQty = Number(it.freeIssueQty ?? calculateFreeIssueQty(it, bQty))
          return sum + bQty + fQty
        }, 0)
        const orderPaymentMethod = getOrderPaymentMethod(o)

        summaryRows.push([
          o.orderNumber,
          o.isTaxInvoice ? "Tax Invoice" : "Regular",
          o.customerName || "",
          customerAddress,
          contactNumber,
          routeName,
          o.customerType || "",
          orderPaymentMethod,
          o.isDelivery ? "Delivery" : "Pickup",
          o.orderDate ? o.orderDate.substring(0, 10) : "",
          o.deliveryDate ? o.deliveryDate.substring(0, 10) : "",
          o.dispatchDate ? o.dispatchDate.substring(0, 10) : "",
          o.SalesPerson?.fullName || "",
          o.poNumber || "",
          totalItemsCount,
          totalOrderQty,
          Number(o.subTotal ?? 0),
          Number(o.taxAmount ?? 0),
          Number(o.totalAmount ?? 0),
          o.status || "",
          o.deliveryOrderStatus || "No DO",
        ])
      })
      const wsSummary = XLSX.utils.aoa_to_sheet(summaryRows)
      wsSummary["!cols"] = [
        { wch: 16 }, { wch: 13 }, { wch: 30 }, { wch: 35 }, { wch: 18 }, { wch: 20 }, { wch: 14 }, { wch: 22 }, { wch: 10 },
        { wch: 13 }, { wch: 13 }, { wch: 13 },
        { wch: 20 }, { wch: 14 },
        { wch: 12 }, { wch: 12 },
        { wch: 17 }, { wch: 17 }, { wch: 17 },
        { wch: 12 }, { wch: 14 },
      ]
      XLSX.utils.book_append_sheet(wb, wsSummary, "Orders Summary")

      // ── Sheet 2: Item Details ────────────────────────────────────────────
      const itemHeader = [
        "Order #", "Customer", "Customer Address", "Contact Number", "Order Date", "SO Status", "DO Status",
        "Item Name", "Code", "Unit", "Qty", "Free Qty", "Total Qty", "Unit Price (LKR)",
        "Discount %", "Tax Item?",
        "Line Total (LKR)",
      ]
      const itemRows: any[][] = [itemHeader]
      orders.forEach((o) => {
        const customerObj = customers.find(c => String(c.id) === String(o.customerId))
        const customerAddress = o.deliveryAddress || customerObj?.address || o.Customer?.address || ""
        const contactNumber = o.contactNumber || customerObj?.contactNumber || o.Customer?.contactNumber || ""

        if (o.items && (o.items as any[]).length > 0) {
          (o.items as any[]).forEach((item: any) => {
            const itemName = item.item?.name || item.Item?.name || item.itemName || item.name || ""
            const itemCode = item.code || item.item?.barcode || item.Item?.sku || ""
            const itemUnit = item.item?.unit || item.Item?.unit || item.unit || ""
            const billedQty = Number(item.qty ?? 0)
            const freeQty = Number(item.freeIssueQty ?? calculateFreeIssueQty(item, billedQty))
            const totalQty = billedQty + freeQty

            itemRows.push([
              o.orderNumber,
              o.customerName || "",
              customerAddress,
              contactNumber,
              o.orderDate ? o.orderDate.substring(0, 10) : "",
              o.status || "",
              o.deliveryOrderStatus || "No DO",
              itemName,
              itemCode,
              itemUnit,
              billedQty,
              freeQty,
              totalQty,
              Number(item.price ?? 0),
              Number(item.discount ?? 0),
              item.isTaxItem ? "Yes" : "No",
              Number(item.total ?? (billedQty * (item.price ?? 0))),
            ])
          })
        } else {
          itemRows.push([
            o.orderNumber, o.customerName || "",
            customerAddress, contactNumber,
            o.orderDate ? o.orderDate.substring(0, 10) : "",
            o.status || "", o.deliveryOrderStatus || "No DO",
            "", "", "", "", "", "", "", "", "", "",
          ])
        }
      })
      const wsItems = XLSX.utils.aoa_to_sheet(itemRows)
      wsItems["!cols"] = [
        { wch: 16 }, { wch: 30 }, { wch: 35 }, { wch: 18 }, { wch: 13 }, { wch: 12 }, { wch: 14 },
        { wch: 30 }, { wch: 14 }, { wch: 10 }, { wch: 10 }, { wch: 10 }, { wch: 10 }, { wch: 16 },
        { wch: 11 }, { wch: 10 }, { wch: 16 },
      ]
      XLSX.utils.book_append_sheet(wb, wsItems, "Item Details")

      // ── Sheet 3: Item Total Qty Summary ──────────────────────────────────
      const itemSummaryMap = new Map<string, {
        itemCode: string
        itemName: string
        unit: string
        totalBilledQty: number
        totalFreeQty: number
        totalCombinedQty: number
        ordersCount: number
        orderNumbers: Set<string>
        totalAmount: number
      }>()

      orders.forEach((o) => {
        if (o.items && Array.isArray(o.items)) {
          o.items.forEach((item: any) => {
            const itemId = item.itemId ?? item.item?.id ?? item.Item?.id ?? item.code ?? item.name
            const key = String(itemId || item.itemName || item.item?.name || "Unknown")
            const itemName = item.item?.name || item.Item?.name || item.itemName || item.name || "Unknown Item"
            const itemCode = item.code || item.item?.barcode || item.Item?.sku || item.item?.code || "-"
            const unit = item.item?.unit || item.Item?.unit || item.unit || ""
            const billedQty = Number(item.qty ?? 0)
            const freeQty = Number(item.freeIssueQty ?? calculateFreeIssueQty(item, billedQty))
            const lineTotal = Number(item.total ?? (billedQty * Number(item.price ?? 0)))

            if (!itemSummaryMap.has(key)) {
              itemSummaryMap.set(key, {
                itemCode,
                itemName,
                unit,
                totalBilledQty: 0,
                totalFreeQty: 0,
                totalCombinedQty: 0,
                ordersCount: 0,
                orderNumbers: new Set<string>(),
                totalAmount: 0,
              })
            }

            const record = itemSummaryMap.get(key)!
            record.totalBilledQty += billedQty
            record.totalFreeQty += freeQty
            record.totalCombinedQty += (billedQty + freeQty)
            record.totalAmount += lineTotal
            if (o.orderNumber) {
              record.orderNumbers.add(o.orderNumber)
            }
          })
        }
      })

      const sheet3Header = [
        "Item Code",
        "Item Name",
        "Unit",
        "Total Billed Qty",
        "Total Free Qty",
        "Total Qty",
        "Orders Count",
        "Total Amount (LKR)",
      ]
      const sheet3Rows: any[][] = [sheet3Header]

      let grandBilledQty = 0
      let grandFreeQty = 0
      let grandTotalQty = 0
      let grandTotalAmount = 0

      // Sort items by name alphabetically
      const sortedItemSummary = Array.from(itemSummaryMap.values()).sort((a, b) =>
        a.itemName.localeCompare(b.itemName)
      )

      sortedItemSummary.forEach((rec) => {
        grandBilledQty += rec.totalBilledQty
        grandFreeQty += rec.totalFreeQty
        grandTotalQty += rec.totalCombinedQty
        grandTotalAmount += rec.totalAmount

        sheet3Rows.push([
          rec.itemCode,
          rec.itemName,
          rec.unit,
          rec.totalBilledQty,
          rec.totalFreeQty,
          rec.totalCombinedQty,
          rec.orderNumbers.size,
          Number(rec.totalAmount.toFixed(2)),
        ])
      })

      // Summary row at the bottom
      if (sortedItemSummary.length > 0) {
        sheet3Rows.push([
          "TOTAL",
          `${sortedItemSummary.length} Unique Items`,
          "",
          grandBilledQty,
          grandFreeQty,
          grandTotalQty,
          orders.length,
          Number(grandTotalAmount.toFixed(2)),
        ])
      }

      const wsItemSummary = XLSX.utils.aoa_to_sheet(sheet3Rows)
      wsItemSummary["!cols"] = [
        { wch: 16 }, // Item Code
        { wch: 35 }, // Item Name
        { wch: 10 }, // Unit
        { wch: 16 }, // Total Billed Qty
        { wch: 16 }, // Total Free Qty
        { wch: 14 }, // Total Qty
        { wch: 14 }, // Orders Count
        { wch: 18 }, // Total Amount (LKR)
      ]
      XLSX.utils.book_append_sheet(wb, wsItemSummary, "Item Total Qty Summary")

      // ── Sheet 4: Customer Order Summary ──────────────────────────────────
      const customerSummaryGroups = groupOrdersByCustomer(orders).sort(
        (a, b) => b.orderCount - a.orderCount || b.totalAmount - a.totalAmount || a.customerName.localeCompare(b.customerName)
      )
      const customerSheetHeader = [
        "Customer",
        "Customer Type",
        "Customer Address",
        "Contact Number",
        "Total Orders",
        "Pending",
        "Approved",
        "Delivered",
        "Cancelled / Rejected",
        "Total Amount (LKR)",
      ]
      const customerSheetRows: any[][] = [customerSheetHeader]
      let csOrdersTotal = 0
      let csPendingTotal = 0
      let csApprovedTotal = 0
      let csDeliveredTotal = 0
      let csCancelledTotal = 0
      let csAmountTotal = 0

      customerSummaryGroups.forEach((g) => {
        const cancelledRejected = g.cancelledCount + g.rejectedCount
        csOrdersTotal += g.orderCount
        csPendingTotal += g.pendingCount
        csApprovedTotal += g.approvedCount
        csDeliveredTotal += g.deliveredCount
        csCancelledTotal += cancelledRejected
        csAmountTotal += g.totalAmount

        const customerObj = customers.find(c => String(c.id) === String(g.customerId))
        const address = g.customerAddress || customerObj?.address || ""
        const contact = g.contactNumber || customerObj?.contactNumber || ""

        customerSheetRows.push([
          g.customerName,
          g.customerType,
          address,
          contact,
          g.orderCount,
          g.pendingCount,
          g.approvedCount,
          g.deliveredCount,
          cancelledRejected,
          Number(g.totalAmount.toFixed(2)),
        ])
      })

      if (customerSummaryGroups.length > 0) {
        customerSheetRows.push([
          "TOTAL",
          `${customerSummaryGroups.length} Customers`,
          "",
          "",
          csOrdersTotal,
          csPendingTotal,
          csApprovedTotal,
          csDeliveredTotal,
          csCancelledTotal,
          Number(csAmountTotal.toFixed(2)),
        ])
      }

      const wsCustomerSummary = XLSX.utils.aoa_to_sheet(customerSheetRows)
      wsCustomerSummary["!cols"] = [
        { wch: 32 },
        { wch: 16 },
        { wch: 35 },
        { wch: 18 },
        { wch: 14 },
        { wch: 12 },
        { wch: 12 },
        { wch: 12 },
        { wch: 20 },
        { wch: 18 },
      ]
      XLSX.utils.book_append_sheet(wb, wsCustomerSummary, "Customer Order Summary")

      // ── Sheet 5: Payment Type Wise Sales (by Customer Payment Method) ────
      interface PaymentMethodSalesGroup {
        paymentMethod: string
        orderCount: number
        customerKeys: Set<string>
        pendingCount: number
        approvedCount: number
        deliveredCount: number
        cancelledRejectedCount: number
        subTotalAmount: number
        taxAmount: number
        totalAmount: number
        rows: Array<{
          paymentMethod: string
          orderNumber: string
          invoiceType: string
          orderDate: string
          customerName: string
          customerType: string
          routeName: string
          salesPerson: string
          soStatus: string
          doStatus: string
          subTotal: number
          taxAmount: number
          totalAmount: number
        }>
      }

      const paymentMethodGroupMap = new Map<string, PaymentMethodSalesGroup>()
      const allUniqueCustomerKeys = new Set<string>()
      let pmOrdersTotal = 0
      let pmPendingTotal = 0
      let pmApprovedTotal = 0
      let pmDeliveredTotal = 0
      let pmCancelledRejectedTotal = 0
      let pmSubTotalGrand = 0
      let pmTaxGrand = 0
      let pmSalesGrand = 0

      orders.forEach((o) => {
        const pm = getOrderPaymentMethod(o)
        const customerKey = o.customerId ? `id_${o.customerId}` : `name_${(o.customerName || "").toLowerCase()}`
        const routeName = o.Route?.routeName || routes.find(r => String(r.id) === String(o.routeId))?.routeName || ""
        const salesPerson = o.SalesPerson?.fullName || ""
        const orderDateStr = o.orderDate ? o.orderDate.substring(0, 10) : ""
        const subTotal = Number(o.subTotal ?? 0)
        const taxAmount = Number(o.taxAmount ?? 0)
        const totalAmount = Number(o.totalAmount ?? 0)

        if (!paymentMethodGroupMap.has(pm)) {
          paymentMethodGroupMap.set(pm, {
            paymentMethod: pm,
            orderCount: 0,
            customerKeys: new Set<string>(),
            pendingCount: 0,
            approvedCount: 0,
            deliveredCount: 0,
            cancelledRejectedCount: 0,
            subTotalAmount: 0,
            taxAmount: 0,
            totalAmount: 0,
            rows: [],
          })
        }

        const group = paymentMethodGroupMap.get(pm)!
        group.orderCount += 1
        group.customerKeys.add(customerKey)
        group.subTotalAmount += subTotal
        group.taxAmount += taxAmount
        group.totalAmount += totalAmount

        allUniqueCustomerKeys.add(customerKey)
        pmOrdersTotal += 1
        pmSubTotalGrand += subTotal
        pmTaxGrand += taxAmount
        pmSalesGrand += totalAmount

        if (o.status === "Pending") {
          group.pendingCount += 1
          pmPendingTotal += 1
        } else if (o.status === "Approved") {
          group.approvedCount += 1
          pmApprovedTotal += 1
        } else if (o.status === "Cancelled" || o.status === "Rejected") {
          group.cancelledRejectedCount += 1
          pmCancelledRejectedTotal += 1
        }

        if (o.deliveryOrderStatus === "Delivered") {
          group.deliveredCount += 1
          pmDeliveredTotal += 1
        }

        group.rows.push({
          paymentMethod: pm,
          orderNumber: o.orderNumber,
          invoiceType: o.isTaxInvoice ? "Tax Invoice" : "Regular",
          orderDate: orderDateStr,
          customerName: o.customerName || "",
          customerType: o.customerType || "",
          routeName,
          salesPerson,
          soStatus: o.status || "",
          doStatus: o.deliveryOrderStatus || "No DO",
          subTotal,
          taxAmount,
          totalAmount,
        })
      })

      const sortedPaymentGroups = Array.from(paymentMethodGroupMap.values()).sort((a, b) => {
        if (a.paymentMethod === "Unspecified" && b.paymentMethod !== "Unspecified") return 1
        if (b.paymentMethod === "Unspecified" && a.paymentMethod !== "Unspecified") return -1
        return b.totalAmount - a.totalAmount || b.orderCount - a.orderCount || a.paymentMethod.localeCompare(b.paymentMethod)
      })

      const paymentTypeSheetRows: any[][] = []

      // Section 1: Payment Type Wise Sales Summary
      paymentTypeSheetRows.push(["PAYMENT TYPE WISE SALES SUMMARY"])
      paymentTypeSheetRows.push([
        "Payment Method",
        "Total Orders",
        "Customers Count",
        "Pending",
        "Approved",
        "Delivered",
        "Cancelled / Rejected",
        "Sub Total (LKR)",
        "Tax Amount (LKR)",
        "Total Sales (LKR)",
        "Share of Sales (%)",
      ])

      sortedPaymentGroups.forEach((g) => {
        const sharePct = pmSalesGrand > 0
          ? `${((g.totalAmount / pmSalesGrand) * 100).toFixed(1)}%`
          : "0.0%"
        paymentTypeSheetRows.push([
          g.paymentMethod,
          g.orderCount,
          g.customerKeys.size,
          g.pendingCount,
          g.approvedCount,
          g.deliveredCount,
          g.cancelledRejectedCount,
          Number(g.subTotalAmount.toFixed(2)),
          Number(g.taxAmount.toFixed(2)),
          Number(g.totalAmount.toFixed(2)),
          sharePct,
        ])
      })

      if (sortedPaymentGroups.length > 0) {
        paymentTypeSheetRows.push([
          "TOTAL",
          pmOrdersTotal,
          allUniqueCustomerKeys.size,
          pmPendingTotal,
          pmApprovedTotal,
          pmDeliveredTotal,
          pmCancelledRejectedTotal,
          Number(pmSubTotalGrand.toFixed(2)),
          Number(pmTaxGrand.toFixed(2)),
          Number(pmSalesGrand.toFixed(2)),
          pmSalesGrand > 0 ? "100.0%" : "0.0%",
        ])
      }

      // Blank separator row + Section 2: Detailed Orders by Payment Method
      paymentTypeSheetRows.push([])
      paymentTypeSheetRows.push(["PAYMENT TYPE WISE SALES DETAILS"])
      paymentTypeSheetRows.push([
        "Payment Method",
        "Order #",
        "Invoice Type",
        "Order Date",
        "Customer",
        "Customer Type",
        "Route",
        "Sales Person",
        "SO Status",
        "DO Status",
        "Sub Total (LKR)",
        "Tax Amount (LKR)",
        "Total Amount (LKR)",
      ])

      sortedPaymentGroups.forEach((g) => {
        g.rows.forEach((r) => {
          paymentTypeSheetRows.push([
            r.paymentMethod,
            r.orderNumber,
            r.invoiceType,
            r.orderDate,
            r.customerName,
            r.customerType,
            r.routeName,
            r.salesPerson,
            r.soStatus,
            r.doStatus,
            Number(r.subTotal.toFixed(2)),
            Number(r.taxAmount.toFixed(2)),
            Number(r.totalAmount.toFixed(2)),
          ])
        })
      })

      const wsPaymentTypeSales = XLSX.utils.aoa_to_sheet(paymentTypeSheetRows)
      wsPaymentTypeSales["!cols"] = [
        { wch: 28 }, // Payment Method
        { wch: 16 }, // Order # / Total Orders
        { wch: 15 }, // Invoice Type / Customers Count
        { wch: 13 }, // Order Date / Pending
        { wch: 30 }, // Customer / Approved
        { wch: 15 }, // Customer Type / Delivered
        { wch: 20 }, // Route / Cancelled
        { wch: 20 }, // Sales Person / Sub Total
        { wch: 16 }, // SO Status / Tax Amount
        { wch: 16 }, // DO Status / Total Sales
        { wch: 18 }, // Sub Total / Share %
        { wch: 18 }, // Tax Amount (LKR)
        { wch: 18 }, // Total Amount (LKR)
      ]
      XLSX.utils.book_append_sheet(wb, wsPaymentTypeSales, "Payment Type Wise Sales")

      const selectedPaymentMethodLabel = searchPaymentMethod !== "ALL"
        ? searchPaymentMethod.replace(/[^a-zA-Z0-9_-]/g, "_").replace(/_+/g, "_")
        : null

      const activeFilters = [
        searchStatus !== "ALL" ? searchStatus : null,
        searchDeliveryOrderStatus !== "ALL" ? searchDeliveryOrderStatus : null,
        searchIsTaxInvoice !== "ALL" ? searchIsTaxInvoice : null,
        selectedPaymentMethodLabel,
      ].filter(Boolean).join("_")

      XLSX.writeFile(wb, `SalesOrders_${activeFilters ? activeFilters + "_" : ""}${dateStr}.xlsx`)
    } catch (err: any) {
      console.error("Export failed:", err)
      toastr.error("Export failed: " + (err.message || "Unknown error"))
    } finally {
      setExporting(false)
    }
  }

  return (
    <ERPLayout>
      <div className="space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h1 className="text-xl font-bold leading-tight">Sales Orders</h1>
            <p className="text-xs text-muted-foreground">Manage customer orders and deliveries</p>
          </div>

          <div className="flex items-center gap-1.5">
            <Button
              variant="outline"
              size="sm"
              onClick={exportSalesOrdersExcel}
              disabled={exporting}
              className="h-8 text-xs border-green-600 text-green-700 hover:bg-green-50"
            >
              {exporting ? <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" /> : <FileDown className="h-3.5 w-3.5 mr-1.5" />}
              {exporting ? "Exporting..." : "Export Excel"}
            </Button>

            <Dialog open={openDialog} onOpenChange={setOpenDialog}>
              <DialogTrigger asChild>
                <Button size="sm" className="h-8 text-xs" onClick={() => {
                  setNewOrder({
                    customerId: "",
                    routeId: "",
                    idSalesPerson: "",
                    isDelivery: false,
                    orderDate: getToday(),
                    deliveryDate: "",
                    deliveryAddress: "",
                    poNumber: "",
                    dispatchDate: "",
                    timeSlot: "",
                    items: [],
                    isTaxInvoice: false,
                  })
                  setOpenDialog(true)
                }}>
                  <Plus className="h-3.5 w-3.5 mr-1.5" />
                  Create New Order
                </Button>
              </DialogTrigger>
              <DialogContent className="max-w-6xl max-h-[92vh] overflow-y-auto p-3.5 gap-2">
                <DialogHeader className="pb-1.5 border-b space-y-0">
                  <DialogTitle className="text-base font-bold tracking-tight">Create New Sales Order</DialogTitle>
                </DialogHeader>
                <div className="space-y-2.5 text-xs">
                  {/* Compact Order Details Form Strip */}
                  <div className="bg-slate-50/70 border border-slate-200/80 rounded-md p-2.5 space-y-2">
                    <div className="grid grid-cols-2 md:grid-cols-6 gap-2">
                      <div>
                        <Label htmlFor="orderDate" className="text-[11px] text-slate-600">Order Date <span className="text-red-600">*</span></Label>
                        <Input
                          disabled
                          id="orderDate"
                          type="date"
                          className="h-7 text-xs mt-0.5 bg-white"
                          value={newOrder.orderDate}
                          onChange={(e) => setNewOrder({ ...newOrder, orderDate: e.target.value })}
                        />
                      </div>
                      <div className="col-span-2 md:col-span-3">
                        <Label htmlFor="customer" className="text-[11px] text-slate-600">Customer <span className="text-red-600">*</span></Label>
                        <div className="mt-0.5">
                          <CustomerSelect
                            customers={customers}
                            value={newOrder.customerId}
                            onValueChange={(id) => {
                              const value = id ? String(id) : ""
                              setNewOrder((prev) => {
                                const selectedCust = customers.find((cust) => String(cust.id) === value)
                                const defaultDeliveryDate = selectedCust?.type !== "Supermarket" ? getToday() : ""

                                return {
                                  ...prev,
                                  customerId: value,
                                  routeId: (selectedCust as any)?.routes?.[0]?.id ? String((selectedCust as any).routes[0].id) : "",
                                  deliveryAddress: selectedCust?.address || "",
                                  isTaxInvoice: selectedCust?.isTaxInclusive || false,
                                  deliveryDate: defaultDeliveryDate,
                                  dispatchDate: "",
                                  timeSlot: ""
                                }
                              })
                            }}
                            placeholder="Select customer..."
                            showMainBadge={true}
                            className="w-full h-7 text-xs font-normal bg-white"
                          />
                        </div>
                      </div>
                      <div>
                        <Label htmlFor="isDelivery" className="text-[11px] text-slate-600">Order Type</Label>
                        <div className="flex items-center gap-2 h-7 mt-0.5">
                          <span className={`text-[11px] ${!newOrder.isDelivery ? 'text-blue-600 font-semibold' : 'text-muted-foreground'}`}>
                            Pickup
                          </span>
                          <Switch
                            id="isDelivery"
                            checked={newOrder.isDelivery}
                            onCheckedChange={(checked) => {
                              const updatedOrder = {
                                ...newOrder,
                                isDelivery: checked,
                                deliveryDate: !checked ? getToday() : newOrder.deliveryDate,
                                dispatchDate: "",
                                timeSlot: ""
                              }
                              setNewOrder(updatedOrder)
                            }}
                          />
                          <span className={`text-[11px] ${newOrder.isDelivery ? 'text-green-600 font-semibold' : 'text-muted-foreground'}`}>
                            Delivery
                          </span>
                        </div>
                      </div>
                      <div>
                        <Label htmlFor="isTaxInvoice" className="text-[11px] text-slate-600">Invoice Type</Label>
                        <div className="flex items-center gap-2 h-7 mt-0.5">
                          <span className={`text-[11px] ${!newOrder.isTaxInvoice ? 'text-blue-600 font-semibold' : 'text-muted-foreground'}`}>
                            Regular
                          </span>
                          <Switch
                            id="isTaxInvoice"
                            checked={newOrder.isTaxInvoice && (selectedCustomer?.isTaxInclusive || false)}
                            disabled={!selectedCustomer?.isTaxInclusive}
                            onCheckedChange={(checked) => {
                              setNewOrder({ ...newOrder, isTaxInvoice: checked && (selectedCustomer?.isTaxInclusive || false) })
                            }}
                          />
                          <span className={`text-[11px] ${newOrder.isTaxInvoice && selectedCustomer?.isTaxInclusive ? 'text-green-600 font-semibold' : 'text-muted-foreground'}`}>
                            Tax
                          </span>
                        </div>
                      </div>
                    </div>

                    {/* Inline Customer Status / Credit Alerts */}
                    {(isCheckingLimit || customerOutstanding?.creditExceeded || (!isCheckingLimit && newOrder.customerId && !customerOutstanding?.creditExceeded && customerOutstanding?.creditLimit > 0) || (selectedCustomer?.isTaxInclusive && newOrder.isTaxInvoice && selectedCustomer?.taxNumber) || (newOrder.customerId && availableItems.length === 0)) && (
                      <div className="flex flex-wrap items-center gap-2">
                        {isCheckingLimit && (
                          <div className="text-[10px] text-muted-foreground flex items-center gap-1">
                            <HourglassIcon className="h-3 w-3 animate-spin" />
                            <span>Checking credit limit & discounts...</span>
                          </div>
                        )}
                        {customerOutstanding?.creditExceeded && (
                          <div className="w-full bg-red-50 border border-red-200 text-red-800 px-2.5 py-1.5 rounded-md flex items-center justify-between gap-2 text-[11px]">
                            <div className="flex items-center gap-1.5">
                              <AlertTriangle className="h-3.5 w-3.5 text-red-600 shrink-0" />
                              <span className="font-semibold">Credit Limit Exceeded!</span>
                            </div>
                            <div className="flex items-center gap-3 font-mono text-[10px]">
                              <span>Out: <b className="text-red-700">LKR {parseFloat(customerOutstanding.totalOutstanding).toLocaleString('en-US', { minimumFractionDigits: 2 })}</b></span>
                              <span>Limit: <b>LKR {parseFloat(customerOutstanding.creditLimit).toLocaleString('en-US', { minimumFractionDigits: 2 })}</b></span>
                            </div>
                          </div>
                        )}
                        {!isCheckingLimit && newOrder.customerId && !customerOutstanding?.creditExceeded && customerOutstanding?.creditLimit > 0 && (
                          <div className="bg-green-50 border border-green-200/80 text-green-800 px-2 py-0.5 rounded flex items-center gap-1.5 text-[10px]">
                            <CheckCircle2 className="h-3 w-3 text-green-600" />
                            <span>Credit OK • Available: <b>LKR {(parseFloat(customerOutstanding.creditLimit) - parseFloat(customerOutstanding.totalOutstanding)).toLocaleString('en-US', { minimumFractionDigits: 2 })}</b></span>
                          </div>
                        )}
                        {selectedCustomer?.isTaxInclusive && newOrder.isTaxInvoice && selectedCustomer?.taxNumber && (
                          <span className="bg-blue-50 border border-blue-200/80 text-blue-800 px-2 py-0.5 rounded font-mono text-[10px]">
                            TIN: {selectedCustomer.taxNumber}
                          </span>
                        )}
                        {newOrder.customerId && availableItems.length === 0 && (
                          <span className="text-[10px] text-orange-700 bg-orange-50 border border-orange-200 px-2 py-0.5 rounded">
                            No items available for this customer
                          </span>
                        )}
                      </div>
                    )}

                    <div className="grid grid-cols-2 md:grid-cols-6 gap-2">
                      <div>
                        <Label htmlFor="deliveryDate" className="text-[11px] text-slate-600">
                          {newOrder.isDelivery ? "Delivery Date" : "Pickup Date"} <span className="text-red-600">*</span>
                        </Label>
                        <Input
                          id="deliveryDate"
                          type="date"
                          className="h-7 text-xs mt-0.5 bg-white"
                          value={newOrder.deliveryDate}
                          onChange={(e) => setNewOrder({ ...newOrder, deliveryDate: e.target.value })}
                          min={getToday()}
                          disabled={!newOrder.customerId}
                        />
                      </div>
                      {newOrder.isDelivery && (
                        <div>
                          <Label htmlFor="dispatchDate" className="text-[11px] text-slate-600">Dispatch Date <span className="text-red-600">*</span></Label>
                          <Input
                            id="dispatchDate"
                            type="date"
                            className="h-7 text-xs mt-0.5 bg-white"
                            value={newOrder.dispatchDate}
                            onChange={(e) => setNewOrder({ ...newOrder, dispatchDate: e.target.value })}
                            min={getToday()}
                            disabled={!newOrder.customerId}
                          />
                        </div>
                      )}
                      <div className={newOrder.isDelivery ? "col-span-2" : "col-span-2 md:col-span-3"}>
                        <Label htmlFor="deliveryAddress" className="text-[11px] text-slate-600">
                          {newOrder.isDelivery ? "Delivery Address" : "Address"} <span className="text-red-600">*</span>
                        </Label>
                        <Input
                          id="deliveryAddress"
                          className="h-7 text-xs mt-0.5 bg-white"
                          placeholder={newOrder.isDelivery ? "Enter delivery address" : "Enter address"}
                          value={newOrder.deliveryAddress}
                          onChange={(e) => setNewOrder({ ...newOrder, deliveryAddress: e.target.value })}
                        />
                      </div>
                      <div>
                        <Label htmlFor="salesPerson" className="text-[11px] text-slate-600">Sales Person</Label>
                        <Select
                          value={newOrder.idSalesPerson}
                          onValueChange={(value) => {
                            setNewOrder({ ...newOrder, idSalesPerson: value })
                          }}
                        >
                          <SelectTrigger id="salesPerson" className="h-7 text-xs mt-0.5 bg-white">
                            <SelectValue placeholder="Select rep" />
                          </SelectTrigger>
                          <SelectContent>
                            {salesPersons.map((sp) => (
                              <SelectItem className="text-xs" key={sp.id} value={String(sp.id)}>
                                {sp.fullName}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>
                      <div>
                        <Label htmlFor="poNumber" className="text-[11px] text-slate-600">PO Number</Label>
                        <Input
                          id="poNumber"
                          className="h-7 text-xs mt-0.5 bg-white"
                          placeholder="PO #"
                          value={newOrder.poNumber}
                          onChange={(e) => setNewOrder({ ...newOrder, poNumber: e.target.value })}
                        />
                      </div>
                    </div>
                  </div>

                  {/* Compact Order Items Section */}
                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <div className="flex items-center gap-2">
                        <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-600">
                          Order Items ({newOrder.items.length}) <span className="text-red-600">*</span>
                        </span>
                        {newOrder.customerId && (
                          <span className={`px-1.5 py-0 rounded-full text-[10px] font-medium ${availableItems.length > 0
                            ? 'bg-green-100 text-green-700'
                            : 'bg-orange-100 text-orange-700'
                            }`}>
                            {availableItems.length} available
                          </span>
                        )}
                      </div>
                      <Button
                        variant="outline"
                        size="sm"
                        className="h-7 px-2 text-xs"
                        onClick={() => {
                          const updatedItems = [...newOrder.items, {
                            itemId: 0,
                            qty: 1,
                            price: 0,
                            discount: 0,
                            Item: null,
                            item: null,
                            itemPriceId: 0,
                            code: "",
                            isTaxItem: false,
                            discountedAmount: 0,
                            excludingTaxAmount: 0,
                            total: 0,
                          } as SalesOrderItem]
                          setNewOrder({ ...newOrder, items: updatedItems })
                          setError("")
                        }}
                        disabled={availableItems.length === 0}
                      >
                        <Plus className="h-3 w-3 mr-1" />
                        Add Item
                      </Button>
                    </div>
                    {(() => {
                      const showExclTaxCol = Boolean(newOrder.isTaxInvoice && (selectedCustomer?.isTaxInclusive || false))
                      const effectiveTaxRatePct = currentLocation && parseFloat(currentLocation.taxRate) > 0
                        ? parseFloat(currentLocation.taxRate)
                        : 18
                      const taxRateValue = effectiveTaxRatePct / 100

                      return (
                        <div className="border rounded-md overflow-hidden">
                          <div className="max-h-[260px] overflow-y-auto">
                            <Table className="min-w-[760px] w-full text-[11px]">
                              <TableHeader className="sticky top-0 z-10 bg-slate-100">
                                <TableRow className="h-7 hover:bg-slate-100">
                                  <TableHead className="py-1 px-2 h-7 min-w-[260px]">Item Name</TableHead>
                                  <TableHead className="py-1 px-2 h-7">Code</TableHead>
                                  <TableHead className="py-1 px-2 h-7">Qty</TableHead>
                                  <TableHead className="py-1 px-2 h-7 text-center">Free</TableHead>
                                  <TableHead className="py-1 px-2 h-7 text-right">Price</TableHead>
                                  <TableHead className="py-1 px-2 h-7">Disc %</TableHead>
                                  <TableHead className="py-1 px-2 h-7 text-right">Disc. Price</TableHead>
                                  {showExclTaxCol && <TableHead className="py-1 px-2 h-7 text-right">Excl. Tax</TableHead>}
                                  <TableHead className="py-1 px-2 h-7 text-right">Total</TableHead>
                                  <TableHead className="py-1 px-1.5 h-7 w-8"></TableHead>
                                </TableRow>
                              </TableHeader>
                              <TableBody>
                                {newOrder.items.length === 0 ? (
                                  <TableRow>
                                    <TableCell colSpan={showExclTaxCol ? 10 : 9} className="text-center py-5 text-xs text-muted-foreground">
                                      {availableItems.length === 0
                                        ? "Select a customer to add items."
                                        : 'No items added. Click "Add Item" to get started.'}
                                    </TableCell>
                                  </TableRow>
                                ) : (
                                  newOrder.items.map((item, index) => {
                                    const selectedItem = availableItems.find(ai => ai.item.id === item.itemId)
                                    const sellingPrice = selectedItem?.item?.sellingPrice || 0
                                    const unit = selectedItem?.item?.unit
                                    const isTaxItem = item.isTaxItem || selectedItem?.item?.isTaxInclusive || false

                                    const itemTotals = calculateItemTotals(
                                      item.qty,
                                      sellingPrice,
                                      item.discount || 0,
                                      isTaxItem,
                                      newOrder.isTaxInvoice,
                                      taxRateValue
                                    )

                                    return (
                                      <TableRow key={index} className="hover:bg-slate-50/70">
                                        <TableCell className="py-1 px-2">
                                          <Popover open={itemPopoverOpen === index} onOpenChange={(open) => setItemPopoverOpen(open ? index : null)}>
                                            <PopoverTrigger asChild>
                                              <Button
                                                variant="outline"
                                                role="combobox"
                                                className="w-full justify-between h-7 px-2 text-xs font-normal"
                                              >
                                                <span className="truncate">
                                                  {item.itemId
                                                    ? availableItems.find((ai) => ai.item.id === item.itemId)?.item.name
                                                    : "Select item..."}
                                                </span>
                                                <ChevronsUpDown className="ml-1.5 h-3.5 w-3.5 shrink-0 opacity-50" />
                                              </Button>
                                            </PopoverTrigger>
                                            <PopoverContent className="w-[340px] p-0" align="start">
                                              <Command>
                                                <CommandInput placeholder="Search item..." className="h-8 text-xs" />
                                                <CommandList>
                                                  <CommandEmpty>No item found.</CommandEmpty>
                                                  <CommandGroup>
                                                    {availableItems.map((availableItem) => (
                                                      <CommandItem
                                                        key={availableItem.item.id}
                                                        value={availableItem.item.name + " " + (availableItem.item.sku || "")}
                                                        onSelect={() => {
                                                          const value = availableItem.item.id
                                                          const selected = availableItems.find(ai => ai.item.id === value)
                                                          const updatedItems = [...newOrder.items]
                                                          updatedItems[index] = {
                                                            ...updatedItems[index],
                                                            itemId: value,
                                                            price: selected?.item?.sellingPrice || 0,
                                                            discount: (() => {
                                                              const categoryId = selected?.item?.categoryId || selected?.item?.Category?.id
                                                              const categoryDiscount = selectedCustomer?.CategoryDiscounts?.find(
                                                                (cd: any) => cd.categoryId === categoryId
                                                              )
                                                              return categoryDiscount ? categoryDiscount.discountPercentage : (selectedCustomer?.discountRate || 0)
                                                            })(),
                                                            isTaxItem: selected?.item?.isTaxInclusive || false,
                                                            discountedAmount: 0,
                                                            excludingTaxAmount: 0,
                                                            total: 0,
                                                          }
                                                          setNewOrder({ ...newOrder, items: updatedItems })
                                                          setItemPopoverOpen(null)
                                                        }}
                                                      >
                                                        <Check
                                                          className={cn(
                                                            "mr-2 h-3.5 w-3.5",
                                                            item.itemId === availableItem.item.id ? "opacity-100" : "opacity-0"
                                                          )}
                                                        />
                                                        <div className="flex flex-col">
                                                          <div className="font-medium text-xs">{availableItem.item.name}</div>
                                                          <div className="flex items-center gap-1.5 text-[10px] text-muted-foreground">
                                                            <span>Stock: {availableItem.availability.totalAvailableQuantity}</span>
                                                            {availableItem.item.sku && (
                                                              <>
                                                                <span>•</span>
                                                                <span>{availableItem.item.sku}</span>
                                                              </>
                                                            )}
                                                          </div>
                                                        </div>
                                                      </CommandItem>
                                                    ))}
                                                  </CommandGroup>
                                                </CommandList>
                                              </Command>
                                            </PopoverContent>
                                          </Popover>
                                        </TableCell>
                                        <TableCell className="py-1 px-2 whitespace-nowrap">
                                          {selectedItem?.customerItemCode?.code ? (
                                            <span className="bg-blue-50 text-blue-700 border border-blue-200/70 px-1 py-0 rounded font-mono text-[10px]">
                                              {selectedItem.customerItemCode.code}
                                            </span>
                                          ) : (
                                            <span className="text-muted-foreground">-</span>
                                          )}
                                        </TableCell>
                                        <TableCell className="py-1 px-2">
                                          <div className="flex items-center gap-1">
                                            <Input
                                              type="number"
                                              min={1}
                                              placeholder="Qty"
                                              value={item.qty}
                                              onChange={(e) => {
                                                const newQty = Number(e.target.value)
                                                if (newQty >= 1) {
                                                  const updatedItems = [...newOrder.items]
                                                  updatedItems[index].qty = newQty
                                                  setNewOrder({ ...newOrder, items: updatedItems })
                                                }
                                              }}
                                              className={`h-7 w-20 px-1.5 text-xs ${selectedItem && item.qty > (selectedItem?.availability?.totalAvailableQuantity || 0) ? 'border-amber-500 focus:border-amber-500' : ''}`}
                                            />
                                            {unit && <span className="text-[10px] text-muted-foreground">{unit}</span>}
                                          </div>
                                          {selectedItem && item.qty > (selectedItem?.availability?.totalAvailableQuantity || 0) && (
                                            <p className="text-[10px] text-amber-600 font-medium leading-tight mt-0.5">
                                              Avail: {selectedItem.availability?.totalAvailableQuantity || 0}
                                            </p>
                                          )}
                                        </TableCell>
                                        <TableCell className="py-1 px-2 text-center whitespace-nowrap">
                                          {(() => {
                                            const freeQty = calculateFreeIssueQty(selectedItem, item.qty)
                                            return freeQty > 0 ? (
                                              <Badge variant="outline" className="bg-purple-50 text-purple-700 border-purple-200 font-semibold text-[10px] px-1 py-0 h-4">
                                                +{freeQty}
                                              </Badge>
                                            ) : (
                                              <span className="text-muted-foreground">0</span>
                                            )
                                          })()}
                                        </TableCell>
                                        <TableCell className="py-1 px-2 text-right tabular-nums whitespace-nowrap">
                                          {sellingPrice.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                        </TableCell>
                                        <TableCell className="py-1 px-2">
                                          <Input
                                            type="number"
                                            min={0}
                                            max={100}
                                            placeholder="0"
                                            value={item.discount || 0}
                                            onChange={(e) => {
                                              const value = Number(e.target.value)
                                              if (value >= 0 && value <= 100) {
                                                const updatedItems = [...newOrder.items]
                                                updatedItems[index].discount = value
                                                setNewOrder({ ...newOrder, items: updatedItems })
                                              }
                                            }}
                                            className="w-16 h-7 px-1.5 text-xs"
                                          />
                                        </TableCell>
                                        <TableCell className="py-1 px-2 text-right tabular-nums whitespace-nowrap">
                                          <span className="font-medium text-slate-800">
                                            {itemTotals.afterDiscount.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                          </span>
                                        </TableCell>
                                        {showExclTaxCol && (
                                          <TableCell className="py-1 px-2 text-right tabular-nums whitespace-nowrap">
                                            {isTaxItem ? (
                                              <span className="font-medium text-blue-700">
                                                {itemTotals.excludingTaxAmount.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                              </span>
                                            ) : (
                                              <span className="text-muted-foreground">-</span>
                                            )}
                                          </TableCell>
                                        )}
                                        <TableCell className="py-1 px-2 text-right tabular-nums whitespace-nowrap">
                                          <span className="font-semibold text-green-700">
                                            {itemTotals.total.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                          </span>
                                        </TableCell>
                                        <TableCell className="py-1 px-1.5 text-center">
                                          <Button
                                            variant="ghost"
                                            size="icon"
                                            onClick={() => {
                                              const updatedItems = newOrder.items.filter((_, i) => i !== index)
                                              setNewOrder({ ...newOrder, items: updatedItems })
                                            }}
                                            className="h-6 w-6 text-red-500 hover:text-red-700 hover:bg-red-50"
                                          >
                                            <Trash2 className="h-3.5 w-3.5" />
                                          </Button>
                                        </TableCell>
                                      </TableRow>
                                    )
                                  })
                                )}
                              </TableBody>
                            </Table>
                          </div>
                        </div>
                      )
                    })()}

                    {/* Insufficient Stock Compact Warning */}
                    {(() => {
                      const insufficientItems = newOrder.items
                        .map((item) => {
                          const selectedItem = availableItems.find(ai => ai.item.id === item.itemId)
                          const availableQty = selectedItem?.availability?.totalAvailableQuantity || 0
                          if (selectedItem && item.qty > availableQty) {
                            return {
                              name: selectedItem.item.name,
                              code: selectedItem.customerItemCode?.code || selectedItem.item.sku || '',
                              requested: item.qty,
                              available: availableQty,
                              unit: selectedItem.item.unit || ''
                            }
                          }
                          return null
                        })
                        .filter(Boolean) as { name: string; code: string; requested: number; available: number; unit: string }[]

                      if (insufficientItems.length === 0) return null

                      return (
                        <div className="bg-amber-50 border border-amber-200 text-amber-900 px-2.5 py-1.5 rounded-md flex items-start gap-2 mt-2 text-[11px]">
                          <AlertTriangle className="h-3.5 w-3.5 text-amber-600 shrink-0 mt-0.5" />
                          <div className="flex-1">
                            <span className="font-semibold text-amber-800">Insufficient Stock Warning</span>
                            <span className="text-amber-700 ml-1">(order can still be created):</span>
                            <div className="flex flex-wrap gap-x-3 gap-y-0.5 mt-0.5 text-[10px]">
                              {insufficientItems.map((it, idx) => (
                                <span key={idx}>
                                  <b>{it.name}</b>: Req {it.requested} / Avail {it.available} {it.unit}
                                </span>
                              ))}
                            </div>
                          </div>
                        </div>
                      )
                    })()}
                  </div>

                  {/* Compact Totals & Submit Bar */}
                  <div className="flex flex-wrap justify-between items-center pt-2 border-t gap-2">
                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs tabular-nums">
                      {(() => {
                        let totalExcludingTax = 0;
                        let totalTax = 0;
                        const effectiveTaxRatePct = currentLocation && parseFloat(currentLocation.taxRate) > 0
                          ? parseFloat(currentLocation.taxRate)
                          : 18;
                        const taxRateValue = effectiveTaxRatePct / 100;

                        for (const item of newOrder.items) {
                          const selectedItem = availableItems.find(ai => ai.item.id === item.itemId)
                          const sellingPrice = selectedItem?.item?.sellingPrice || 0
                          const isTaxItem = item.isTaxItem || selectedItem?.item?.isTaxInclusive || false

                          const itemTotals = calculateItemTotals(
                            item.qty,
                            sellingPrice,
                            item.discount || 0,
                            isTaxItem,
                            newOrder.isTaxInvoice,
                            taxRateValue
                          )

                          totalExcludingTax += itemTotals.total
                          if (isTaxItem) {
                            totalTax += itemTotals.total * taxRateValue
                          }
                        }

                        const finalTotal = totalExcludingTax + totalTax;

                        return (
                          <>
                            <span className="text-muted-foreground">Items: <b className="text-slate-900">{newOrder.items.length}</b></span>
                            <span className="text-slate-600">
                              Subtotal: <b className="text-slate-900">LKR {totalExcludingTax.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</b>
                            </span>
                            {totalTax > 0 && (
                              <span className="text-blue-700">
                                Tax ({effectiveTaxRatePct}%): <b>+LKR {totalTax.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</b>
                              </span>
                            )}
                            <span className="text-sm font-bold text-green-700 bg-green-50 border border-green-200/80 px-2 py-0.5 rounded">
                              Total: LKR {finalTotal.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                            </span>
                          </>
                        )
                      })()}
                    </div>
                    <Button
                      size="sm"
                      onClick={handleCreateOrder}
                      disabled={loading || customerOutstanding?.creditExceeded}
                      className={cn("h-8 px-3 text-xs", customerOutstanding?.creditExceeded ? "bg-red-600 hover:bg-red-700" : "")}
                    >
                      {loading ? "Creating..." : customerOutstanding?.creditExceeded ? "Credit Limit Exceeded" : "Create Order"}
                    </Button>
                  </div>
                  {error && <div className="text-xs text-red-600 font-medium">{error}</div>}
                </div>
              </DialogContent>
            </Dialog>
          </div>
        </div>

        {/* Summary Cards - Compact */}
        <div className="grid gap-2.5 grid-cols-2 md:grid-cols-4">
          <Card className="border-l-4 border-l-slate-600">
            <CardContent className="px-3 py-2">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-medium text-muted-foreground">Total Orders</span>
                <ShoppingCart className="h-3.5 w-3.5 text-slate-500" />
              </div>
              <div className="flex items-baseline justify-between gap-2 mt-1">
                <span className="text-lg font-bold leading-none tabular-nums">{totalOrders}</span>
                <span className="text-[11px] font-medium text-muted-foreground tabular-nums truncate">
                  LKR {summaryData.totalAmount.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </span>
              </div>
            </CardContent>
          </Card>

          <Card className="border-l-4 border-l-green-500">
            <CardContent className="px-3 py-2">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-medium text-muted-foreground">Approved Orders</span>
                <CheckCircle className="h-3.5 w-3.5 text-green-500" />
              </div>
              <div className="flex items-baseline justify-between gap-2 mt-1">
                <span className="text-lg font-bold leading-none tabular-nums">{summaryData.totalApprovedCount}</span>
                <span className="text-[11px] font-medium text-muted-foreground tabular-nums truncate">
                  LKR {summaryData.totalApprovedAmount.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </span>
              </div>
            </CardContent>
          </Card>

          <Card className="border-l-4 border-l-orange-500">
            <CardContent className="px-3 py-2">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-medium text-muted-foreground">Pending Orders</span>
                <Clock className="h-3.5 w-3.5 text-orange-500" />
              </div>
              <div className="flex items-baseline justify-between gap-2 mt-1">
                <span className="text-lg font-bold leading-none tabular-nums">{summaryData.totalPendingCount}</span>
                <span className="text-[11px] font-medium text-muted-foreground tabular-nums truncate">
                  LKR {summaryData.totalPendingAmount.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </span>
              </div>
            </CardContent>
          </Card>

          <Card className="border-l-4 border-l-blue-500">
            <CardContent className="px-3 py-2">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-medium text-muted-foreground">Delivered Orders</span>
                <CheckCircle className="h-3.5 w-3.5 text-blue-500" />
              </div>
              <div className="flex items-baseline justify-between gap-2 mt-1">
                <span className="text-lg font-bold leading-none tabular-nums">{summaryData.totalDeliveredCount}</span>
                <span className="text-[11px] font-medium text-muted-foreground tabular-nums truncate">
                  LKR {summaryData.totalDeliveredAmount.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </span>
              </div>
            </CardContent>
          </Card>
        </div>

        {/* Orders List */}
        <Card>
          <CardHeader className="p-2 bg-slate-50/70 border-b border-slate-200/80 space-y-1.5">
            {/* View Switcher & Customer-Wise Controls */}
            <div className="flex flex-wrap items-center justify-between gap-1.5">
              <div className="inline-flex items-center rounded-md bg-slate-200/70 p-0.5 border border-slate-200">
                <button
                  type="button"
                  onClick={() => setViewMode("list")}
                  className={cn(
                    "inline-flex items-center gap-1 rounded px-2.5 py-1 text-[11px] font-medium transition-all",
                    viewMode === "list"
                      ? "bg-white text-slate-900 shadow-sm"
                      : "text-slate-600 hover:text-slate-900"
                  )}
                >
                  <List className="h-3 w-3" />
                  All Orders
                  <Badge variant="secondary" className="ml-0.5 px-1 py-0 text-[10px] h-4">
                    {totalOrders}
                  </Badge>
                </button>
                <button
                  type="button"
                  onClick={() => setViewMode("customer")}
                  className={cn(
                    "inline-flex items-center gap-1 rounded px-2.5 py-1 text-[11px] font-medium transition-all",
                    viewMode === "customer"
                      ? "bg-white text-slate-900 shadow-sm"
                      : "text-slate-600 hover:text-slate-900"
                  )}
                >
                  <Users className="h-3 w-3" />
                  Customer-Wise
                  {viewMode === "customer" && !customerWiseLoading && (
                    <Badge variant="secondary" className="ml-0.5 px-1 py-0 text-[10px] h-4 bg-blue-100 text-blue-700">
                      {customerGroups.length}
                    </Badge>
                  )}
                </button>
              </div>

              {viewMode === "customer" && (
                <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                  {!customerWiseLoading && (
                    <span className="text-muted-foreground">
                      {customerGroups.length} {customerGroups.length === 1 ? "customer" : "customers"} • {customerWiseOrders.length} {customerWiseOrders.length === 1 ? "order" : "orders"}
                    </span>
                  )}
                  <Select
                    value={customerSortBy}
                    onValueChange={(value: "orders_desc" | "orders_asc" | "amount_desc" | "name_asc" | "latest") =>
                      setCustomerSortBy(value)
                    }
                  >
                    <SelectTrigger className="h-7 text-[11px] w-[155px]">
                      <SelectValue placeholder="Sort customers" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem className="text-xs" value="orders_desc">Sort: Most Orders</SelectItem>
                      <SelectItem className="text-xs" value="orders_asc">Sort: Fewest Orders</SelectItem>
                      <SelectItem className="text-xs" value="amount_desc">Sort: Highest Amount</SelectItem>
                      <SelectItem className="text-xs" value="name_asc">Sort: Customer (A-Z)</SelectItem>
                      <SelectItem className="text-xs" value="latest">Sort: Latest Order</SelectItem>
                    </SelectContent>
                  </Select>
                  {customerGroups.length > 0 && (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={toggleExpandAllCustomers}
                      className="h-7 px-2 text-[11px]"
                    >
                      {allCustomersExpanded ? "Collapse All" : "Expand All"}
                    </Button>
                  )}
                </div>
              )}
            </div>

            {/* Search and Filters */}
            <div className="flex flex-wrap items-center gap-1.5 w-full text-[11px]">
              <div className="relative">
                <Search className="absolute left-2 top-1/2 transform -translate-y-1/2 text-gray-400 h-3 w-3" />
                <Input
                  placeholder="Search orders..."
                  value={searchTerm}
                  onChange={(e) => {
                    setSearchTerm(e.target.value)
                    setCurrentPage(1)
                  }}
                  className="pl-7 h-7 text-[11px] w-44 sm:w-48 bg-white"
                />
              </div>
              <CustomerSelect
                customers={customers}
                value={searchCustomerId === "ALL" ? "" : searchCustomerId}
                onValueChange={(id) => {
                  setSearchCustomerId(id ? String(id) : "ALL")
                  setCurrentPage(1)
                }}
                placeholder="All Customers"
                showMainBadge={true}
                className="h-7 text-[11px] font-normal w-[180px] sm:w-[200px] bg-white"
              />
              <Select
                value={searchSalesPersonId}
                onValueChange={(val) => {
                  setSearchSalesPersonId(val)
                  setCurrentPage(1)
                }}
              >
                <SelectTrigger className="h-7 text-[11px] w-[140px] bg-white">
                  <SelectValue placeholder="Sales Person" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem className="text-xs" value="ALL">All Sales Persons</SelectItem>
                  {salesPersons.map((sp) => (
                    <SelectItem className="text-xs" key={sp.id} value={String(sp.id)}>{sp.fullName || 'Unknown'}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Select
                value={searchRouteId}
                onValueChange={(val) => {
                  setSearchRouteId(val)
                  setCurrentPage(1)
                }}
              >
                <SelectTrigger className="h-7 text-[11px] w-[120px] bg-white">
                  <SelectValue placeholder="Route" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem className="text-xs" value="ALL">All Routes</SelectItem>
                  {routes.map((r) => (
                    <SelectItem className="text-xs" key={r.id} value={String(r.id)}>{r.routeName || `Route #${r.id}`}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Select
                value={searchIsTaxInvoice}
                onValueChange={(val) => {
                  setSearchIsTaxInvoice(val)
                  setCurrentPage(1)
                }}
              >
                <SelectTrigger className="h-7 text-[11px] w-[125px] bg-white">
                  <SelectValue placeholder="Invoice Type" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem className="text-xs" value="ALL">All Invoice Types</SelectItem>
                  <SelectItem className="text-xs" value="TAX">Tax Invoice</SelectItem>
                  <SelectItem className="text-xs" value="REGULAR">Regular Invoice</SelectItem>
                </SelectContent>
              </Select>
              <Select
                value={searchPaymentMethod}
                onValueChange={(val) => {
                  setSearchPaymentMethod(val)
                  setCurrentPage(1)
                }}
              >
                <SelectTrigger className="h-7 text-[11px] w-[150px] bg-white">
                  <SelectValue placeholder="Payment Method" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem className="text-xs" value="ALL">All Payment Methods</SelectItem>
                  {paymentMethodOptions.map((pm) => (
                    <SelectItem className="text-xs" key={pm} value={pm}>
                      {pm}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Select
                value={searchStatus}
                onValueChange={(val) => {
                  setSearchStatus(val)
                  setCurrentPage(1)
                }}
              >
                <SelectTrigger className="h-7 text-[11px] w-[112px] bg-white">
                  <SelectValue placeholder="Status" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem className="text-xs" value="ALL">All Statuses</SelectItem>
                  <SelectItem className="text-xs" value="Pending">Pending</SelectItem>
                  <SelectItem className="text-xs" value="Approved">Approved</SelectItem>
                  <SelectItem className="text-xs" value="Rejected">Rejected</SelectItem>
                  <SelectItem className="text-xs" value="Cancelled">Cancelled</SelectItem>
                </SelectContent>
              </Select>
              <Select
                value={searchDeliveryOrderStatus}
                onValueChange={(val) => {
                  setSearchDeliveryOrderStatus(val)
                  setCurrentPage(1)
                }}
              >
                <SelectTrigger className="h-7 text-[11px] w-[125px] bg-white">
                  <SelectValue placeholder="DO Status" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem className="text-xs" value="ALL">All DO Statuses</SelectItem>
                  <SelectItem className="text-xs" value="Pending">DO Pending</SelectItem>
                  <SelectItem className="text-xs" value="Approved">DO Approved</SelectItem>
                  <SelectItem className="text-xs" value="Scheduled">DO Scheduled</SelectItem>
                  <SelectItem className="text-xs" value="Dispatched">DO Dispatched</SelectItem>
                  <SelectItem className="text-xs" value="In Transit">DO In Transit</SelectItem>
                  <SelectItem className="text-xs" value="Delivered">DO Delivered</SelectItem>
                  <SelectItem className="text-xs" value="Finalized">DO Finalized</SelectItem>
                  <SelectItem className="text-xs" value="Failed">DO Failed</SelectItem>
                  <SelectItem className="text-xs" value="Cancelled">DO Cancelled</SelectItem>
                </SelectContent>
              </Select>

              {/* Order Date Quick Preset */}
              <Select
                value={datePreset}
                onValueChange={handleDatePresetChange}
              >
                <SelectTrigger className="h-7 text-[11px] w-[115px] bg-white">
                  <SelectValue placeholder="Date Range" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem className="text-xs" value="ALL">All Dates</SelectItem>
                  <SelectItem className="text-xs" value="TODAY">Today</SelectItem>
                  <SelectItem className="text-xs" value="YESTERDAY">Yesterday</SelectItem>
                  <SelectItem className="text-xs" value="THIS_WEEK">This Week</SelectItem>
                  <SelectItem className="text-xs" value="THIS_MONTH">This Month</SelectItem>
                  {datePreset === "CUSTOM" && (
                    <SelectItem className="text-xs" value="CUSTOM">Custom Range</SelectItem>
                  )}
                </SelectContent>
              </Select>

              {/* Order Date From */}
              <Popover>
                <PopoverTrigger asChild>
                  <Button
                    variant="outline"
                    size="sm"
                    className={cn(
                      "h-7 px-2 justify-start text-left font-normal text-[11px] min-w-[118px] gap-1 bg-white",
                      !startDate && "text-muted-foreground"
                    )}
                  >
                    <CalendarIcon className="h-3 w-3 text-slate-500 shrink-0" />
                    <span>{startDate ? format(startDate, "dd/MM/yyyy") : "Order From"}</span>
                    {startDate && (
                      <span
                        role="button"
                        tabIndex={0}
                        className="ml-auto rounded-full p-0.5 hover:bg-slate-200 text-slate-500 hover:text-slate-700"
                        onClick={(e) => {
                          e.stopPropagation()
                          handleStartDateChange(undefined)
                        }}
                      >
                        <X className="h-3 w-3" />
                      </span>
                    )}
                  </Button>
                </PopoverTrigger>
                <PopoverContent className="w-auto p-0" align="start">
                  <Calendar
                    mode="single"
                    selected={startDate}
                    onSelect={handleStartDateChange}
                    initialFocus
                  />
                </PopoverContent>
              </Popover>

              {/* Order Date To */}
              <Popover>
                <PopoverTrigger asChild>
                  <Button
                    variant="outline"
                    size="sm"
                    className={cn(
                      "h-7 px-2 justify-start text-left font-normal text-[11px] min-w-[118px] gap-1 bg-white",
                      !endDate && "text-muted-foreground"
                    )}
                  >
                    <CalendarIcon className="h-3 w-3 text-slate-500 shrink-0" />
                    <span>{endDate ? format(endDate, "dd/MM/yyyy") : "Order To"}</span>
                    {endDate && (
                      <span
                        role="button"
                        tabIndex={0}
                        className="ml-auto rounded-full p-0.5 hover:bg-slate-200 text-slate-500 hover:text-slate-700"
                        onClick={(e) => {
                          e.stopPropagation()
                          handleEndDateChange(undefined)
                        }}
                      >
                        <X className="h-3 w-3" />
                      </span>
                    )}
                  </Button>
                </PopoverTrigger>
                <PopoverContent className="w-auto p-0" align="start">
                  <Calendar
                    mode="single"
                    selected={endDate}
                    onSelect={handleEndDateChange}
                    initialFocus
                  />
                </PopoverContent>
              </Popover>

              {isFilterActive && (
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={clearFilters}
                  className="h-7 px-2 text-[11px] text-slate-500 hover:text-red-600 ml-auto flex items-center gap-1"
                >
                  <X className="h-3 w-3" />
                  Clear
                </Button>
              )}
            </div>
          </CardHeader>
          <CardContent className="p-0">
            {viewMode === "customer" ? (
              customerWiseLoading ? (
                <div className="flex items-center justify-center py-6 text-xs">
                  <span className="animate-spin rounded-full h-5 w-5 border-b-2 border-gray-900 mr-2"></span>
                  Loading customer-wise orders...
                </div>
              ) : error && customerWiseOrders.length === 0 ? (
                <div className="text-center text-red-600 py-6 text-xs">{error}</div>
              ) : customerGroups.length === 0 ? (
                <div className="text-center text-muted-foreground py-6 text-xs">No sales orders found.</div>
              ) : (
                <Table className="text-[11px]">
                  <TableHeader>
                    <TableRow className="bg-slate-100/90 h-7 hover:bg-slate-100/90">
                      <TableHead className="w-7 py-1 px-2 h-7"></TableHead>
                      <TableHead className="py-1 px-2 h-7">Customer</TableHead>
                      <TableHead className="py-1 px-2 h-7 text-center">Orders</TableHead>
                      <TableHead className="py-1 px-2 h-7 text-center">Pending</TableHead>
                      <TableHead className="py-1 px-2 h-7 text-center">Approved</TableHead>
                      <TableHead className="py-1 px-2 h-7 text-center">Delivered</TableHead>
                      <TableHead className="py-1 px-2 h-7 text-center">Cancelled</TableHead>
                      <TableHead className="py-1 px-2 h-7">Last Order</TableHead>
                      <TableHead className="py-1 px-2 h-7 text-right">Total (LKR)</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {customerGroups.map((group) => {
                      const isExpanded = Boolean(expandedCustomers[group.key])
                      const cancelledOrRejected = group.cancelledCount + group.rejectedCount

                      return (
                        <Fragment key={group.key}>
                          <TableRow
                            className="cursor-pointer hover:bg-slate-50/90 transition select-none"
                            onClick={() => toggleCustomerExpanded(group.key)}
                          >
                            <TableCell className="py-1.5 px-2">
                              {isExpanded ? (
                                <ChevronDown className="h-3.5 w-3.5 text-muted-foreground" />
                              ) : (
                                <ChevronRight className="h-3.5 w-3.5 text-muted-foreground" />
                              )}
                            </TableCell>
                            <TableCell className="py-1.5 px-2">
                              <div className="font-semibold text-slate-900 leading-tight">{group.customerName}</div>
                              <div className="text-[10px] text-muted-foreground flex items-center gap-1 flex-wrap">
                                {group.customerType && <span>{group.customerType}</span>}
                                {group.customerType && group.contactNumber && <span>•</span>}
                                {group.contactNumber && <span>{group.contactNumber}</span>}
                              </div>
                            </TableCell>
                            <TableCell className="py-1.5 px-2 text-center">
                              <Badge className="bg-blue-100 text-blue-800 hover:bg-blue-100 border border-blue-200 font-semibold px-1.5 py-0 h-5 text-[10px]">
                                {group.orderCount}
                              </Badge>
                            </TableCell>
                            <TableCell className="py-1.5 px-2 text-center tabular-nums">
                              {group.pendingCount > 0 ? (
                                <span className="inline-flex items-center justify-center px-1.5 py-0 rounded-full text-[10px] font-semibold bg-amber-100 text-amber-800">
                                  {group.pendingCount}
                                </span>
                              ) : (
                                <span className="text-muted-foreground">0</span>
                              )}
                            </TableCell>
                            <TableCell className="py-1.5 px-2 text-center tabular-nums">
                              {group.approvedCount > 0 ? (
                                <span className="inline-flex items-center justify-center px-1.5 py-0 rounded-full text-[10px] font-semibold bg-green-100 text-green-800">
                                  {group.approvedCount}
                                </span>
                              ) : (
                                <span className="text-muted-foreground">0</span>
                              )}
                            </TableCell>
                            <TableCell className="py-1.5 px-2 text-center tabular-nums">
                              {group.deliveredCount > 0 ? (
                                <span className="inline-flex items-center justify-center px-1.5 py-0 rounded-full text-[10px] font-semibold bg-sky-100 text-sky-800">
                                  {group.deliveredCount}
                                </span>
                              ) : (
                                <span className="text-muted-foreground">0</span>
                              )}
                            </TableCell>
                            <TableCell className="py-1.5 px-2 text-center tabular-nums">
                              {cancelledOrRejected > 0 ? (
                                <span className="inline-flex items-center justify-center px-1.5 py-0 rounded-full text-[10px] font-semibold bg-red-100 text-red-700">
                                  {cancelledOrRejected}
                                </span>
                              ) : (
                                <span className="text-muted-foreground">0</span>
                              )}
                            </TableCell>
                            <TableCell className="py-1.5 px-2 font-medium whitespace-nowrap">
                              {formatDate(group.latestOrderDate)}
                            </TableCell>
                            <TableCell className="py-1.5 px-2 text-right font-semibold text-green-700 tabular-nums whitespace-nowrap">
                              {group.totalAmount.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                            </TableCell>
                          </TableRow>

                          {isExpanded && (
                            <TableRow className="bg-slate-50/80 hover:bg-slate-50/80">
                              <TableCell colSpan={9} className="p-2">
                                <div className="rounded border bg-white overflow-x-auto">
                                  <Table className="text-[11px]">
                                    <TableHeader>
                                      <TableRow className="bg-slate-100/80 h-7 hover:bg-slate-100/80">
                                        <TableHead className="py-1 px-2 h-7">Order #</TableHead>
                                        <TableHead className="py-1 px-2 h-7">Type & Route</TableHead>
                                        <TableHead className="py-1 px-2 h-7">Sales Person</TableHead>
                                        <TableHead className="py-1 px-2 h-7">Order Date</TableHead>
                                        <TableHead className="py-1 px-2 h-7">Delivery</TableHead>
                                        <TableHead className="py-1 px-2 h-7">Dispatch</TableHead>
                                        <TableHead className="py-1 px-2 h-7 text-right">Amount (LKR)</TableHead>
                                        <TableHead className="py-1 px-2 h-7">Payment</TableHead>
                                        <TableHead className="py-1 px-2 h-7">SO</TableHead>
                                        <TableHead className="py-1 px-2 h-7">DO</TableHead>
                                        <TableHead className="py-1 px-2 h-7">Actions</TableHead>
                                      </TableRow>
                                    </TableHeader>
                                    <TableBody>
                                      {group.orders.map((order) => (
                                        <TableRow key={order.id} className="hover:bg-slate-50/80 transition">
                                          <TableCell className="py-1 px-2">
                                            <div className="flex items-center gap-1 flex-wrap">
                                              <span className="font-semibold text-blue-700">{order.orderNumber}</span>
                                              {order.isTaxInvoice && (
                                                <span className="text-[9px] px-1 py-0 rounded bg-blue-50 text-blue-700 border border-blue-200 font-medium">Tax</span>
                                              )}
                                            </div>
                                            {order.poNumber && (
                                              <div className="text-[10px] text-muted-foreground">PO: {order.poNumber}</div>
                                            )}
                                          </TableCell>
                                          <TableCell className="py-1 px-2">
                                            {renderOrderDeliveryBadges(order)}
                                          </TableCell>
                                          <TableCell className="py-1 px-2 whitespace-nowrap">
                                            {order.SalesPerson?.fullName || "-"}
                                          </TableCell>
                                          <TableCell className="py-1 px-2 whitespace-nowrap">
                                            <div className="font-medium leading-tight">{order.orderDate ? formatDate(order.orderDate) : formatDate(order.createdAt || "")}</div>
                                            {order.createdAt && (
                                              <div className="text-[10px] text-muted-foreground">
                                                {format(new Date(order.createdAt), "dd/MM/yy p")}
                                              </div>
                                            )}
                                          </TableCell>
                                          <TableCell className="py-1 px-2 whitespace-nowrap">{formatDate(order.deliveryDate || "")}</TableCell>
                                          <TableCell className="py-1 px-2 whitespace-nowrap font-medium">{formatDate(order.dispatchDate || "")}</TableCell>
                                          <TableCell className="text-right py-1 px-2 tabular-nums whitespace-nowrap">
                                            <span className="font-semibold text-green-700">
                                              {Number(order.totalAmount ?? 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                            </span>
                                          </TableCell>
                                          <TableCell className="py-1 px-2">{renderPaymentTypeBadges(order)}</TableCell>
                                          <TableCell className="py-1 px-2">{getStatusBadge(order.status)}</TableCell>
                                          <TableCell className="py-1 px-2">{getStatusBadge(order.deliveryOrderStatus ? order.deliveryOrderStatus : "Pending")}</TableCell>
                                          <TableCell className="py-1 px-2">{renderOrderActions(order)}</TableCell>
                                        </TableRow>
                                      ))}
                                    </TableBody>
                                  </Table>
                                </div>
                              </TableCell>
                            </TableRow>
                          )}
                        </Fragment>
                      )
                    })}

                    <TableRow className="bg-slate-100/90 hover:bg-slate-100/90 font-semibold border-t-2">
                      <TableCell className="py-1.5 px-2"></TableCell>
                      <TableCell className="py-1.5 px-2">
                        Total ({customerGroups.length} {customerGroups.length === 1 ? "Customer" : "Customers"})
                      </TableCell>
                      <TableCell className="py-1.5 px-2 text-center">
                        <Badge className="bg-slate-800 text-white hover:bg-slate-800 px-1.5 py-0 h-5 text-[10px]">
                          {customerWiseTotals.orderCount}
                        </Badge>
                      </TableCell>
                      <TableCell className="py-1.5 px-2 text-center text-amber-700 tabular-nums">{customerWiseTotals.pendingCount}</TableCell>
                      <TableCell className="py-1.5 px-2 text-center text-green-700 tabular-nums">{customerWiseTotals.approvedCount}</TableCell>
                      <TableCell className="py-1.5 px-2 text-center text-sky-700 tabular-nums">{customerWiseTotals.deliveredCount}</TableCell>
                      <TableCell className="py-1.5 px-2 text-center text-red-700 tabular-nums">{customerWiseTotals.cancelledRejectedCount}</TableCell>
                      <TableCell className="py-1.5 px-2">-</TableCell>
                      <TableCell className="py-1.5 px-2 text-right text-green-800 tabular-nums">
                        {customerWiseTotals.totalAmount.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                      </TableCell>
                    </TableRow>
                  </TableBody>
                </Table>
              )
            ) : loading ? (
              <div className="flex items-center justify-center py-6 text-xs">
                <span className="animate-spin rounded-full h-5 w-5 border-b-2 border-gray-900 mr-2"></span>
                Loading orders...
              </div>
            ) : error && salesOrders.length === 0 ? (
              <div className="text-center text-red-600 py-6 text-xs">{error}</div>
            ) : totalOrders === 0 ? (
              <div className="text-center text-muted-foreground py-6 text-xs">No sales orders found.</div>
            ) : (
              <>
                <div className="overflow-x-auto">
                  <Table className="text-[11px]">
                    <TableHeader>
                      <TableRow className="bg-slate-100/90 h-7 hover:bg-slate-100/90">
                        <TableHead className="py-1 px-2 h-7">Order #</TableHead>
                        <TableHead className="py-1 px-2 h-7">Customer</TableHead>
                        <TableHead className="py-1 px-2 h-7">Order Date</TableHead>
                        <TableHead className="py-1 px-2 h-7">Delivery</TableHead>
                        <TableHead className="py-1 px-2 h-7">Dispatch</TableHead>
                        <TableHead className="py-1 px-2 h-7 text-right">Amount (LKR)</TableHead>
                        <TableHead className="py-1 px-2 h-7">Payment</TableHead>
                        <TableHead className="py-1 px-2 h-7">SO Status</TableHead>
                        <TableHead className="py-1 px-2 h-7">DO Status</TableHead>
                        <TableHead className="py-1 px-2 h-7">Actions</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {salesOrders.length === 0 ? (
                        <TableRow>
                          <TableCell colSpan={10} className="text-center py-6 text-xs text-muted-foreground">
                            No orders on this page
                          </TableCell>
                        </TableRow>
                      ) : (
                        salesOrders.map((order) => (
                          <TableRow key={order.id} className="hover:bg-slate-50/90 transition">
                            <TableCell className="py-1.5 px-2 whitespace-nowrap">
                              <div className="flex items-center gap-1">
                                <span className="font-semibold text-blue-700">{order.orderNumber}</span>
                                {order.isTaxInvoice && (
                                  <span className="text-[9px] px-1 py-0 rounded bg-blue-50 text-blue-700 border border-blue-200 font-medium">
                                    Tax
                                  </span>
                                )}
                              </div>
                              {order.poNumber && (
                                <div className="text-[10px] text-muted-foreground">PO: {order.poNumber}</div>
                              )}
                            </TableCell>
                            <TableCell className="py-1.5 px-2">
                              <div className="font-medium text-slate-900 leading-tight">{order.customerName}</div>
                              <div className="text-[10px] text-muted-foreground flex items-center gap-1 flex-wrap mt-0.5">
                                <span>{order.customerType}</span>
                                <span>•</span>
                                {renderOrderDeliveryBadges(order)}
                              </div>
                            </TableCell>
                            <TableCell className="py-1.5 px-2 whitespace-nowrap">
                              <div className="font-medium leading-tight">{order.orderDate ? formatDate(order.orderDate) : formatDate(order.createdAt || "")}</div>
                              {order.createdAt && (
                                <div className="text-[10px] text-muted-foreground">
                                  {format(new Date(order.createdAt), "dd/MM/yy p")}
                                </div>
                              )}
                            </TableCell>
                            <TableCell className="py-1.5 px-2 whitespace-nowrap">{formatDate(order.deliveryDate || "")}</TableCell>
                            <TableCell className="py-1.5 px-2 whitespace-nowrap font-medium">{formatDate(order.dispatchDate || "")}</TableCell>
                            <TableCell className="text-right py-1.5 px-2 tabular-nums whitespace-nowrap">
                              <span className="font-semibold text-green-700">
                                {Number(order.totalAmount ?? 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                              </span>
                            </TableCell>
                            <TableCell className="py-1.5 px-2">{renderPaymentTypeBadges(order)}</TableCell>
                            <TableCell className="py-1.5 px-2">{getStatusBadge(order.status)}</TableCell>
                            <TableCell className="py-1.5 px-2">{getStatusBadge(order.deliveryOrderStatus ? order.deliveryOrderStatus : "Pending")}</TableCell>
                            <TableCell className="py-1.5 px-2">{renderOrderActions(order)}</TableCell>
                          </TableRow>
                        ))
                      )}
                    </TableBody>
                  </Table>
                </div>

                {/* Results Summary and Pagination */}
                <ResultsSummary />
                <PaginationControls />
              </>
            )}
          </CardContent>
        </Card>

        {/* View Order Dialog */}
        <Dialog open={!!viewOrder} onOpenChange={() => setViewOrder(null)}>
          <DialogContent className="max-w-5xl max-h-[92vh] overflow-y-auto p-3.5 gap-2">
            <DialogHeader className="pb-2 border-b space-y-0">
              <div className="flex flex-wrap items-center justify-between gap-2 pr-6">
                <div className="flex items-center gap-1.5 flex-wrap">
                  <DialogTitle className="text-base font-bold tracking-tight">
                    Order {viewOrder?.orderNumber}
                  </DialogTitle>
                  {viewOrder && (
                    <>
                      {getStatusBadge(viewOrder.status)}
                      {getStatusBadge(viewOrder.deliveryOrderStatus ? viewOrder.deliveryOrderStatus : "Pending")}
                      <span className={`px-1.5 py-0 rounded text-[10px] font-medium leading-5 ${viewOrder.isDelivery
                        ? 'bg-green-100 text-green-700'
                        : 'bg-blue-100 text-blue-700'
                        }`}>
                        {viewOrder.isDelivery ? 'Delivery' : 'Pickup'}
                      </span>
                      {viewOrder.isTaxInvoice && (
                        <Badge variant="outline" className="text-[10px] px-1.5 py-0 h-5 bg-blue-50 text-blue-700 border-blue-200 font-medium">
                          Tax Invoice ({viewOrder.taxRate}%)
                        </Badge>
                      )}
                    </>
                  )}
                </div>
                {viewOrder?.orderDate && (
                  <span className="text-[11px] text-muted-foreground font-medium">
                    {formatDate(viewOrder.orderDate)}
                  </span>
                )}
              </div>
            </DialogHeader>
            {viewOrder && (
              <div className="space-y-2.5 text-xs">
                {/* Cancellation Alert */}
                {viewOrder.status === "Cancelled" && viewOrder.cancelReason && (
                  <div className="bg-red-50 px-2.5 py-1.5 rounded-md border border-red-200 flex items-center gap-2 text-xs">
                    <span className="font-semibold text-red-800 shrink-0">Cancelled:</span>
                    <span className="text-red-700">{viewOrder.cancelReason}</span>
                  </div>
                )}

                {/* Order Metadata Strip */}
                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-6 gap-x-3 gap-y-1.5 bg-slate-50 border border-slate-200/80 px-2.5 py-2 rounded-md">
                  <div>
                    <div className="text-[10px] uppercase tracking-wide text-muted-foreground">Order Date</div>
                    <div className="text-xs font-medium">{formatDate(viewOrder.orderDate)}</div>
                  </div>
                  <div>
                    <div className="text-[10px] uppercase tracking-wide text-muted-foreground">{viewOrder.isDelivery ? "Delivery Date" : "Pickup Date"}</div>
                    <div className="text-xs font-medium">{formatDate(viewOrder.deliveryDate || "")}</div>
                  </div>
                  <div>
                    <div className="text-[10px] uppercase tracking-wide text-muted-foreground">Dispatch Date</div>
                    <div className="text-xs font-medium">{viewOrder.isDelivery ? formatDate(viewOrder.dispatchDate || "") : "-"}</div>
                  </div>
                  <div>
                    <div className="text-[10px] uppercase tracking-wide text-muted-foreground">Route</div>
                    <div className="text-xs font-medium truncate">
                      {viewOrder.Route?.routeName || routes.find(r => String(r.id) === String(viewOrder.routeId))?.routeName || "-"}
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] uppercase tracking-wide text-muted-foreground">PO Number</div>
                    <div className="text-xs font-medium truncate">{viewOrder.poNumber || "-"}</div>
                  </div>
                  <div>
                    <div className="text-[10px] uppercase tracking-wide text-muted-foreground">Payment</div>
                    <div className="mt-0.5">{renderPaymentTypeBadges(viewOrder)}</div>
                  </div>
                </div>

                {/* Customer & Sales Person Compact Cards */}
                <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
                  <div className={cn(
                    "border border-blue-200/70 rounded-md px-2.5 py-1.5 bg-blue-50/60",
                    viewOrder.SalesPerson ? "md:col-span-2" : "md:col-span-3"
                  )}>
                    <div className="flex items-center justify-between gap-2 mb-0.5">
                      <span className="text-[10px] font-semibold uppercase tracking-wide text-blue-800">Customer</span>
                      {viewOrder.isTaxInvoice && viewOrder.customerTaxNumber && (
                        <span className="text-[10px] font-mono bg-white/80 text-blue-800 border border-blue-200 px-1.5 py-0 rounded">
                          TIN: {viewOrder.customerTaxNumber}
                        </span>
                      )}
                    </div>
                    <div className="font-semibold text-xs text-slate-900 leading-tight">{viewOrder.customerName}</div>
                    <div className="text-[11px] text-slate-600 flex flex-wrap items-center gap-x-2 gap-y-0.5 mt-0.5">
                      {viewOrder.contactNumber && <span>{viewOrder.contactNumber}</span>}
                      {viewOrder.contactNumber && viewOrder.deliveryAddress && <span className="text-slate-300">•</span>}
                      {viewOrder.deliveryAddress && <span className="truncate">{viewOrder.deliveryAddress}</span>}
                    </div>
                  </div>
                  {viewOrder.SalesPerson && (
                    <div className="border border-amber-200/70 rounded-md px-2.5 py-1.5 bg-amber-50/60">
                      <div className="text-[10px] font-semibold uppercase tracking-wide text-amber-800 mb-0.5">Sales Person</div>
                      <div className="font-semibold text-xs text-slate-900 leading-tight">{viewOrder.SalesPerson.fullName || "N/A"}</div>
                      <div className="text-[11px] text-slate-600 mt-0.5">{viewOrder.SalesPerson.mobile || "N/A"}</div>
                    </div>
                  )}
                </div>

                {/* Compact Items Table */}
                <div>
                  <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-600 mb-1">
                    Items ({(viewOrder.items || []).length})
                  </div>
                  <div className="border rounded-md overflow-hidden">
                    <div className="max-h-[260px] overflow-y-auto">
                      <Table className="text-[11px]">
                        <TableHeader className="sticky top-0 z-10 bg-slate-100">
                          <TableRow className="h-7 hover:bg-slate-100">
                            <TableHead className="py-1 px-2 h-7">Item</TableHead>
                            <TableHead className="py-1 px-2 h-7 text-right">Qty</TableHead>
                            <TableHead className="py-1 px-2 h-7 text-right">Free</TableHead>
                            <TableHead className="py-1 px-2 h-7 text-right">Price</TableHead>
                            <TableHead className="py-1 px-2 h-7 text-right">Discount</TableHead>
                            <TableHead className="py-1 px-2 h-7 text-right">Disc. Price</TableHead>
                            <TableHead className="py-1 px-2 h-7 text-right">Excl. Tax</TableHead>
                            <TableHead className="py-1 px-2 h-7 text-right">Total</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {(viewOrder.items || []).map((item, idx) => {
                            const unit = item.item?.unit || (item.Item?.unit) || "";
                            const unitPrice = item.price;
                            const discountAmount = unitPrice * ((item.discount || 0) / 100);
                            const itemName = (item.item?.name || item.Item?.name || 'Unknown Item');
                            const taxRateValue = viewOrder.taxRate ? parseFloat(viewOrder.taxRate.toString()) / 100 : 0.18;
                            const itemTotals = calculateItemTotals(
                              item.qty,
                              item.price,
                              item.discount || 0,
                              item.isTaxItem || false,
                              viewOrder.isTaxInvoice || false,
                              taxRateValue
                            );

                            return (
                              <TableRow key={idx} className="hover:bg-slate-50/80">
                                <TableCell className="py-1 px-2">
                                  <div className="font-medium text-slate-900 leading-tight">{itemName}</div>
                                  <div className="text-[10px] text-muted-foreground flex items-center gap-1 mt-0.5">
                                    <span>{item.item?.barcode || item.Item?.sku || 'N/A'}</span>
                                  </div>
                                </TableCell>
                                <TableCell className="py-1 px-2 text-right tabular-nums whitespace-nowrap">{item.qty} {unit}</TableCell>
                                <TableCell className="py-1 px-2 text-right tabular-nums whitespace-nowrap">
                                  {(() => {
                                    const freeQty = item.freeIssueQty ?? calculateFreeIssueQty(item, item.qty);
                                    return freeQty > 0 ? (
                                      <Badge variant="outline" className="bg-purple-50 text-purple-700 border-purple-200 font-semibold text-[10px] px-1 py-0 h-4">
                                        +{freeQty}
                                      </Badge>
                                    ) : (
                                      <span className="text-muted-foreground">0</span>
                                    );
                                  })()}
                                </TableCell>
                                <TableCell className="py-1 px-2 text-right tabular-nums whitespace-nowrap">
                                  {Number(unitPrice).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                </TableCell>
                                <TableCell className="py-1 px-2 text-right tabular-nums whitespace-nowrap">
                                  {item.discount && item.discount > 0 ? (
                                    <span className="text-red-600">
                                      {item.discount}% <span className="text-[10px] opacity-80">(-{Number(discountAmount).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })})</span>
                                    </span>
                                  ) : (
                                    <span className="text-muted-foreground">-</span>
                                  )}
                                </TableCell>
                                <TableCell className="py-1 px-2 text-right tabular-nums whitespace-nowrap font-medium text-slate-800">
                                  {item.isTaxItem ? Number(itemTotals.afterDiscount).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '-'}
                                </TableCell>
                                <TableCell className="py-1 px-2 text-right tabular-nums whitespace-nowrap font-medium text-blue-700">
                                  {item.isTaxItem ? Number(itemTotals.excludingTaxAmount).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '-'}
                                </TableCell>
                                <TableCell className="py-1 px-2 text-right tabular-nums whitespace-nowrap font-semibold text-green-700">
                                  {Number(itemTotals.total).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                </TableCell>
                              </TableRow>
                            );
                          })}
                        </TableBody>
                      </Table>
                    </div>
                  </div>
                </div>

                {/* Compact Totals + Created Info + Actions */}
                <div className="flex flex-col sm:flex-row justify-between items-start sm:items-end gap-2.5 pt-2 border-t">
                  <div className="text-[11px] text-muted-foreground">
                    <span className="font-medium text-slate-700">Created: </span>
                    {viewOrder.createdAt ? format(new Date(viewOrder.createdAt), "dd MMM yyyy, p") : "-"}
                    {viewOrder.createdUserName && <span className="ml-1">by <b className="text-slate-700">{viewOrder.createdUserName}</b></span>}
                  </div>

                  <div className="flex flex-col items-end gap-2 w-full sm:w-auto">
                    <div className="w-full sm:w-[250px] bg-slate-50/90 border rounded-md px-3 py-1.5 space-y-0.5 text-xs tabular-nums">
                      {(() => {
                        let totalExcludingTax = 0;
                        let totalTax = 0;
                        const taxRateValue = viewOrder.taxRate ? parseFloat(viewOrder.taxRate.toString()) / 100 : 0.18;

                        (viewOrder.items || []).forEach(item => {
                          const isTaxItem = item.isTaxItem || item.item?.isTaxInclusive || item.Item?.isTaxInclusive || false;
                          const itemTotals = calculateItemTotals(
                            item.qty,
                            item.price,
                            item.discount || 0,
                            isTaxItem,
                            viewOrder.isTaxInvoice || false,
                            taxRateValue
                          );
                          totalExcludingTax += itemTotals.total;
                          if (isTaxItem) {
                            totalTax += itemTotals.total * taxRateValue;
                          }
                        });

                        return (
                          <>
                            <div className="flex justify-between text-slate-600">
                              <span>Subtotal</span>
                              <span className="font-semibold text-slate-900">
                                LKR {totalExcludingTax.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                              </span>
                            </div>
                            {totalTax > 0 && (
                              <div className="flex justify-between text-blue-700">
                                <span>Tax ({viewOrder.taxRate}%)</span>
                                <span className="font-semibold">
                                  +LKR {totalTax.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                </span>
                              </div>
                            )}
                            <div className="flex justify-between font-bold text-sm border-t pt-1">
                              <span>Total</span>
                              <span className="text-green-700">
                                LKR {Number(viewOrder.totalAmount ?? 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                              </span>
                            </div>
                          </>
                        );
                      })()}
                    </div>

                    <div className="flex gap-1.5">
                      {viewOrder.status === "Pending" && (
                        <Button
                          size="sm"
                          onClick={() => handleApproveRejectOrder(viewOrder.id, "Approved")}
                          className="h-7 px-2.5 text-xs bg-green-600 hover:bg-green-700 focus:ring-green-500"
                          disabled={loading}
                        >
                          {loading ? "Approving..." : "Approve Order"}
                        </Button>
                      )}
                      {viewOrder.status === "Approved" && viewOrder.deliveryOrderStatus === "Pending" && (
                        <AlertDialog>
                          <AlertDialogTrigger asChild>
                            <Button size="sm" variant="outline" className="h-7 px-2.5 text-xs text-red-600 border-red-200 hover:bg-red-50 hover:text-red-700">
                              <Trash2 className="h-3.5 w-3.5 mr-1.5" />
                              Cancel Order
                            </Button>
                          </AlertDialogTrigger>
                          <AlertDialogContent>
                            <AlertDialogHeader>
                              <AlertDialogTitle className="text-red-600">Cancel Finalized Order</AlertDialogTitle>
                              <AlertDialogDescription>
                                Are you sure you want to cancel the finalized order <strong>{viewOrder.orderNumber}</strong>?
                                <br /><br />
                                This action will:
                                <ul className="list-disc list-inside mt-2 space-y-1 text-sm text-muted-foreground">
                                  <li>Update the order status to Cancelled</li>
                                  <li>The order cannot be processed for delivery</li>
                                </ul>
                              </AlertDialogDescription>
                            </AlertDialogHeader>
                            <AlertDialogFooter>
                              <AlertDialogCancel>Keep Order</AlertDialogCancel>
                              <AlertDialogAction
                                onClick={() => handleCancelOrder(viewOrder.id)}
                                className="bg-red-600 hover:bg-red-700 focus:ring-red-500"
                                disabled={loading}
                              >
                                {loading ? "Cancelling..." : "Yes, Cancel Order"}
                              </AlertDialogAction>
                            </AlertDialogFooter>
                          </AlertDialogContent>
                        </AlertDialog>
                      )}
                      <Button size="sm" variant="outline" className="h-7 px-2.5 text-xs" onClick={() => setViewOrder(null)}>
                        Close
                      </Button>
                    </div>
                  </div>
                </div>
              </div>
            )}
          </DialogContent>
        </Dialog>

        {/* Edit Order Dialog */}
        <Dialog open={!!editOrder} onOpenChange={() => setEditOrder(null)}>
          <DialogContent className="max-w-6xl max-h-[92vh] overflow-y-auto p-3.5 gap-2">
            <DialogHeader className="pb-1.5 border-b space-y-0">
              <DialogTitle className="text-base font-bold tracking-tight">
                Edit Sales Order {editOrder?.orderNumber ? `— ${editOrder.orderNumber}` : ""}
              </DialogTitle>
            </DialogHeader>
            {editOrder && (
              <div className="space-y-2.5 text-xs">
                {/* Compact Edit Form Strip */}
                <div className="bg-slate-50/70 border border-slate-200/80 rounded-md p-2.5 space-y-2">
                  <div className="grid grid-cols-2 md:grid-cols-6 gap-2">
                    <div>
                      <Label htmlFor="orderDate" className="text-[11px] text-slate-600">Order Date <span className="text-red-600">*</span></Label>
                      <Input
                        disabled
                        id="orderDate"
                        type="date"
                        className="h-7 text-xs mt-0.5 bg-white"
                        value={editOrder.orderDate?.slice(0, 10) || ""}
                        onChange={e => setEditOrder({ ...editOrder, orderDate: e.target.value })}
                      />
                    </div>
                    <div className="col-span-2 md:col-span-3">
                      <Label htmlFor="customer" className="text-[11px] text-slate-600">Customer <span className="text-red-600">*</span></Label>
                      <Input className="h-7 text-xs mt-0.5 bg-white" value={editOrder.customerName} disabled />
                    </div>
                    <div>
                      <Label className="text-[11px] text-slate-600">Order Type</Label>
                      <div className="flex items-center gap-2 h-7 mt-0.5">
                        <span className={`text-[11px] ${!editOrder.isDelivery ? 'text-blue-600 font-semibold' : 'text-muted-foreground'}`}>
                          Pickup
                        </span>
                        <Switch
                          checked={editOrder.isDelivery}
                          onCheckedChange={(checked) => {
                            const updatedOrder = {
                              ...editOrder,
                              isDelivery: checked,
                              deliveryDate: !checked ? getToday() : editOrder.deliveryDate
                            }
                            setEditOrder(updatedOrder)
                          }}
                        />
                        <span className={`text-[11px] ${editOrder.isDelivery ? 'text-green-600 font-semibold' : 'text-muted-foreground'}`}>
                          Delivery
                        </span>
                      </div>
                    </div>
                    <div>
                      <Label htmlFor="editIsTaxInvoice" className="text-[11px] text-slate-600">Invoice Type</Label>
                      <div className="flex items-center gap-2 h-7 mt-0.5">
                        <span className={`text-[11px] ${!(editOrder.isTaxInvoice && editOrder.customerIsTaxInclusive) ? 'text-blue-600 font-semibold' : 'text-muted-foreground'}`}>
                          Regular
                        </span>
                        <Switch
                          id="editIsTaxInvoice"
                          checked={(editOrder.isTaxInvoice || false) && (editOrder.customerIsTaxInclusive || false)}
                          disabled={!editOrder.customerIsTaxInclusive}
                          onCheckedChange={(checked) => {
                            setEditOrder({ ...editOrder, isTaxInvoice: checked && (editOrder.customerIsTaxInclusive || false) })
                          }}
                        />
                        <span className={`text-[11px] ${(editOrder.isTaxInvoice && editOrder.customerIsTaxInclusive) ? 'text-green-600 font-semibold' : 'text-muted-foreground'}`}>
                          Tax
                        </span>
                      </div>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 md:grid-cols-6 gap-2">
                    <div>
                      <Label htmlFor="deliveryDate" className="text-[11px] text-slate-600">
                        {editOrder.isDelivery ? "Delivery Date" : "Pickup Date"} <span className="text-red-600">*</span>
                      </Label>
                      <Input
                        id="deliveryDate"
                        type="date"
                        min={getToday()}
                        className="h-7 text-xs mt-0.5 bg-white"
                        value={editOrder.deliveryDate?.slice(0, 10) || ""}
                        onChange={e => setEditOrder({ ...editOrder, deliveryDate: e.target.value })}
                      />
                    </div>
                    {editOrder.isDelivery && (
                      <div>
                        <Label htmlFor="dispatchDate" className="text-[11px] text-slate-600">Dispatch Date <span className="text-red-600">*</span></Label>
                        <Input
                          id="dispatchDate"
                          type="date"
                          min={getToday()}
                          className="h-7 text-xs mt-0.5 bg-white"
                          value={editOrder.dispatchDate?.slice(0, 10) || ""}
                          onChange={e => setEditOrder({ ...editOrder, dispatchDate: e.target.value })}
                        />
                      </div>
                    )}
                    <div className={editOrder.isDelivery ? "col-span-2" : "col-span-2 md:col-span-3"}>
                      <Label htmlFor="deliveryAddress" className="text-[11px] text-slate-600">
                        {editOrder.isDelivery ? "Delivery Address" : "Address"} <span className="text-red-600">*</span>
                      </Label>
                      <Input
                        id="deliveryAddress"
                        className="h-7 text-xs mt-0.5 bg-white"
                        placeholder={editOrder.isDelivery ? "Enter delivery address" : "Enter address"}
                        value={editOrder.deliveryAddress || ""}
                        onChange={e => setEditOrder({ ...editOrder, deliveryAddress: e.target.value })}
                      />
                    </div>
                    <div>
                      <Label htmlFor="editSalesPerson" className="text-[11px] text-slate-600">Sales Person</Label>
                      <Select
                        value={editOrder.idSalesPerson ? String(editOrder.idSalesPerson) : ""}
                        onValueChange={(value) => {
                          setEditOrder({ ...editOrder, idSalesPerson: Number(value) })
                        }}
                      >
                        <SelectTrigger id="editSalesPerson" className="h-7 text-xs mt-0.5 bg-white">
                          <SelectValue placeholder="Select rep" />
                        </SelectTrigger>
                        <SelectContent>
                          {salesPersons.map((sp) => (
                            <SelectItem className="text-xs" key={sp.id} value={String(sp.id)}>
                              {sp.fullName}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                    <div>
                      <Label htmlFor="editPoNumber" className="text-[11px] text-slate-600">PO Number</Label>
                      <Input
                        id="editPoNumber"
                        className="h-7 text-xs mt-0.5 bg-white"
                        placeholder="PO #"
                        value={editOrder.poNumber}
                        onChange={(e) => setEditOrder({ ...editOrder, poNumber: e.target.value })}
                      />
                    </div>
                  </div>
                </div>

                {/* Compact Edit Items Table */}
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-600">
                      Order Items ({editOrder.items.length}) <span className="text-red-600">*</span>
                    </span>
                    {editOrder.customerIsTaxInclusive && editOrder.isTaxInvoice && editOrder.customerTaxNumber && (
                      <span className="text-[10px] font-mono bg-blue-50 text-blue-700 border border-blue-200 px-1.5 py-0 rounded">
                        TIN: {editOrder.customerTaxNumber}
                      </span>
                    )}
                  </div>
                  <div className="border rounded-md overflow-hidden">
                    <div className="max-h-[260px] overflow-y-auto">
                      <Table className="text-[11px]">
                        <TableHeader className="sticky top-0 z-10 bg-slate-100">
                          <TableRow className="h-7 hover:bg-slate-100">
                            <TableHead className="py-1 px-2 h-7">Item</TableHead>
                            <TableHead className="py-1 px-2 h-7">Qty</TableHead>
                            <TableHead className="py-1 px-2 h-7 text-center">Free</TableHead>
                            <TableHead className="py-1 px-2 h-7 text-right">Price</TableHead>
                            <TableHead className="py-1 px-2 h-7">Disc %</TableHead>
                            <TableHead className="py-1 px-2 h-7 text-right">Disc. Price</TableHead>
                            {editOrder.isTaxInvoice && <TableHead className="py-1 px-2 h-7 text-right">Excl. Tax</TableHead>}
                            <TableHead className="py-1 px-2 h-7 text-right">Total</TableHead>
                            <TableHead className="py-1 px-1.5 h-7 w-8"></TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {editOrder.items.map((item, index) => {
                            const unit = item.item?.unit || item.Item?.unit || "";
                            const unitPrice = item.price;
                            const isTaxItem = item.isTaxItem || item.item?.isTaxInclusive || item.Item?.isTaxInclusive || false;
                            const effectiveTaxRatePct = editOrder.taxRate && Number(editOrder.taxRate.toString()) > 0
                              ? Number(editOrder.taxRate.toString())
                              : (currentLocation && parseFloat(currentLocation.taxRate) > 0 ? parseFloat(currentLocation.taxRate) : 18);
                            const taxRateValue = effectiveTaxRatePct / 100;

                            const itemTotals = calculateItemTotals(
                              item.qty,
                              unitPrice,
                              item.discount || 0,
                              isTaxItem,
                              editOrder.isTaxInvoice || false,
                              taxRateValue
                            );

                            const itemName = item.item?.name || item.Item?.name || 'Unknown Item';

                            return (
                              <TableRow key={index} className="hover:bg-slate-50/70">
                                <TableCell className="py-1 px-2">
                                  <div className="font-medium text-slate-900 leading-tight">{itemName}</div>
                                  <div className="text-[10px] text-muted-foreground flex items-center gap-1 mt-0.5">
                                    <span>{item.item?.barcode || item.Item?.sku || 'N/A'}</span>
                                    {item.customerItemCode && (
                                      <span className="bg-blue-50 text-blue-700 border border-blue-200/70 px-1 py-0 rounded font-mono text-[10px]">
                                        {item.customerItemCode.code}
                                      </span>
                                    )}
                                  </div>
                                </TableCell>
                                <TableCell className="py-1 px-2">
                                  <div className="flex items-center gap-1">
                                    <Input
                                      type="number"
                                      placeholder="Qty"
                                      className="w-20 h-7 px-1.5 text-xs"
                                      value={item.qty}
                                      onChange={e => {
                                        const updatedItems = [...editOrder.items]
                                        updatedItems[index].qty = Number(e.target.value)
                                        setEditOrder({ ...editOrder, items: updatedItems })
                                      }}
                                    />
                                    {unit && <span className="text-[10px] text-muted-foreground">{unit}</span>}
                                  </div>
                                </TableCell>
                                <TableCell className="py-1 px-2 text-center whitespace-nowrap">
                                  {(() => {
                                    const freeQty = calculateFreeIssueQty(item, item.qty)
                                    return freeQty > 0 ? (
                                      <Badge variant="outline" className="bg-purple-50 text-purple-700 border-purple-200 font-semibold text-[10px] px-1 py-0 h-4">
                                        +{freeQty}
                                      </Badge>
                                    ) : (
                                      <span className="text-muted-foreground">0</span>
                                    )
                                  })()}
                                </TableCell>
                                <TableCell className="py-1 px-2 text-right tabular-nums whitespace-nowrap">
                                  {Number(unitPrice ?? 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                </TableCell>
                                <TableCell className="py-1 px-2">
                                  <Input
                                    type="number"
                                    min={0}
                                    max={100}
                                    placeholder="0"
                                    className="w-16 h-7 px-1.5 text-xs"
                                    value={item.discount || 0}
                                    onChange={e => {
                                      const updatedItems = [...editOrder.items]
                                      updatedItems[index].discount = Number(e.target.value)
                                      setEditOrder({ ...editOrder, items: updatedItems })
                                    }}
                                  />
                                </TableCell>
                                <TableCell className="py-1 px-2 text-right tabular-nums whitespace-nowrap font-medium">
                                  {Number(itemTotals.afterDiscount).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                </TableCell>
                                {editOrder.isTaxInvoice && (
                                  <TableCell className="py-1 px-2 text-right tabular-nums whitespace-nowrap">
                                    {isTaxItem ? (
                                      <span className="font-medium text-blue-700">
                                        {itemTotals.excludingTaxAmount.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                      </span>
                                    ) : (
                                      <span className="text-muted-foreground">-</span>
                                    )}
                                  </TableCell>
                                )}
                                <TableCell className="py-1 px-2 text-right tabular-nums whitespace-nowrap">
                                  {item.discount && item.discount > 0 ? (
                                    <div>
                                      <span className="text-[10px] text-muted-foreground line-through mr-1">
                                        {Number(unitPrice * item.qty).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                      </span>
                                      <span className="font-semibold text-green-700">
                                        {itemTotals.total.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                      </span>
                                    </div>
                                  ) : (
                                    <span className="font-semibold text-green-700">
                                      {itemTotals.total.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                    </span>
                                  )}
                                </TableCell>
                                <TableCell className="py-1 px-1.5 text-center">
                                  <Button
                                    variant="ghost"
                                    size="icon"
                                    className="h-6 w-6 text-red-500 hover:text-red-700 hover:bg-red-50"
                                    onClick={() => {
                                      const updatedItems = editOrder.items.filter((_, i) => i !== index)
                                      setEditOrder({ ...editOrder, items: updatedItems })
                                    }}
                                    title="Remove item"
                                  >
                                    <Trash2 className="h-3.5 w-3.5" />
                                  </Button>
                                </TableCell>
                              </TableRow>
                            );
                          })}
                        </TableBody>
                      </Table>
                    </div>
                  </div>
                </div>

                {/* Compact Totals & Save Bar */}
                <div className="flex flex-wrap justify-between items-center pt-2 border-t gap-2">
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs tabular-nums">
                    {(() => {
                      let totalExcludingTax = 0;
                      let totalTax = 0;
                      const effectiveTaxRatePct = editOrder.taxRate && Number(editOrder.taxRate.toString()) > 0
                        ? Number(editOrder.taxRate.toString())
                        : (currentLocation && parseFloat(currentLocation.taxRate) > 0 ? parseFloat(currentLocation.taxRate) : 18);
                      const taxRateValue = effectiveTaxRatePct / 100;

                      for (const item of editOrder.items) {
                        const isTaxItem = item.isTaxItem || item.item?.isTaxInclusive || item.Item?.isTaxInclusive || false;
                        const itemTotals = calculateItemTotals(
                          item.qty,
                          item.price,
                          item.discount || 0,
                          isTaxItem,
                          editOrder.isTaxInvoice || false,
                          taxRateValue
                        );
                        totalExcludingTax += itemTotals.total;
                        if (isTaxItem) {
                          totalTax += itemTotals.total * taxRateValue;
                        }
                      }

                      const finalTotal = totalExcludingTax + totalTax;

                      return (
                        <>
                          <span className="text-muted-foreground">Items: <b className="text-slate-900">{editOrder.items.length}</b></span>
                          <span className="text-slate-600">
                            Subtotal: <b className="text-slate-900">LKR {totalExcludingTax.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</b>
                          </span>
                          {totalTax > 0 && (
                            <span className="text-blue-700">
                              Tax ({effectiveTaxRatePct}%): <b>+LKR {totalTax.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</b>
                            </span>
                          )}
                          <span className="text-sm font-bold text-green-700 bg-green-50 border border-green-200/80 px-2 py-0.5 rounded">
                            Total: LKR {finalTotal.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                          </span>
                        </>
                      )
                    })()}
                  </div>
                  <div className="flex items-center gap-1.5">
                    <Button size="sm" variant="outline" className="h-8 px-3 text-xs" onClick={() => setEditOrder(null)}>
                      Cancel
                    </Button>
                    <Button size="sm" className="h-8 px-3 text-xs" onClick={handleEditOrder} disabled={loading}>
                      {loading ? "Saving..." : "Save Changes"}
                    </Button>
                  </div>
                </div>
                {error && <div className="text-xs text-red-600 font-medium">{error}</div>}
              </div>
            )}
          </DialogContent>
        </Dialog>
      </div>
    </ERPLayout>
  )
}
