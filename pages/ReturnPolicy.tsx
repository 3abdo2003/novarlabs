import React from 'react';

const ReturnPolicy: React.FC = () => {
    const sections = [
        {
            title: '1. All Sales Are Final',
            content: `All purchases made through the Novara Labs website are final. Due to the sensitive nature of our research compounds and the strict handling, storage, and chain-of-custody requirements necessary to maintain product integrity, we do not accept returns or issue refunds under any circumstances. By placing an order, you acknowledge and agree that all sales are final and non-refundable.`,
        },
        {
            title: '2. No Returns Accepted',
            content: `Novara Labs does not accept the return of any products once an order has been shipped. Research-grade compounds require precise environmental controls throughout their lifecycle. Once a product leaves our facility, we cannot verify that it has been stored or handled in accordance with the conditions required to maintain its purity, stability, and safety. For this reason, returned products cannot be restocked or redistributed, and therefore returns are not permitted.`,
        },
        {
            title: '3. No Refunds',
            content: `Refunds will not be issued for any completed order, including but not limited to: change of mind, ordering the wrong product or quantity, dissatisfaction with the product for research purposes, inability to use the product, or any other reason not related to a verified shipping error by Novara Labs. We encourage all customers to carefully review their orders, including product selection, quantity, and shipping details, before completing their purchase.`,
        },
        {
            title: '4. No Exchanges',
            content: `Novara Labs does not offer product exchanges. If you require a different compound or quantity, you must place a new order. Please ensure that all product specifications meet your research requirements before finalizing your purchase. Our product pages and Certificates of Analysis (COAs) provide detailed information to help you make informed decisions.`,
        },
        {
            title: '5. Damaged or Missing Shipments',
            content: `In the rare event that your order arrives with visible shipping damage to the outer packaging or products are missing from your shipment, you must contact our support team at support@novaralabs.eu within 48 hours of delivery. You will be required to provide photographic evidence of the damage and the shipping packaging. Claims submitted after this 48-hour window will not be considered. Novara Labs will review each claim on a case-by-case basis and, at our sole discretion, may offer a one-time reshipment of the affected product(s). This does not constitute a refund.`,
        },
        {
            title: '6. Order Cancellations',
            content: `Orders may only be cancelled if they have not yet entered the processing or fulfillment stage. Once an order has been confirmed and processing has begun, it cannot be cancelled, and no refund will be issued. If you wish to request a cancellation, contact us immediately at support@novaralabs.eu with your order number. We will make reasonable efforts to accommodate your request, but cancellation is not guaranteed.`,
        },
        {
            title: '7. Customer Responsibility',
            content: `It is the customer's sole responsibility to ensure the accuracy of all order details, including product selection, quantities, and shipping address, before submitting an order. Novara Labs is not responsible for errors made by the customer during the ordering process. We strongly recommend double-checking all order details at checkout. Orders placed with incorrect information will be fulfilled as submitted, and no refund or reshipment will be provided for customer errors.`,
        },
        {
            title: '8. Acknowledgement',
            content: `By completing a purchase on the Novara Labs website, you confirm that you have read, understood, and agree to this Return & Refund Policy in its entirety. You acknowledge that all sales are final, that no returns or refunds will be issued, and that you accept full responsibility for verifying your order details before purchase. This policy is incorporated into and forms part of our Terms of Service.`,
        },
        {
            title: '9. Contact Us',
            content: `If you have any questions about this policy or need assistance with a shipping damage claim, please contact our support team at support@novaralabs.eu or visit our contact page. Our team is available to help with any pre-purchase questions to ensure you are ordering the correct products for your research needs.`,
        },
    ];

    return (
        <div className="bg-white min-h-screen">
            {/* Hero Section */}
            <section className="pt-28 sm:pt-32 lg:pt-48 px-4 sm:px-6 lg:px-12 pb-16 sm:pb-20 max-w-screen-2xl mx-auto">
                <div className="text-center lg:text-left">
                    <div className="text-[10px] font-black tracking-[0.4em] text-gray-300 uppercase mb-3 sm:mb-4 lg:mb-8">Legal</div>
                    <h1 className="text-3xl sm:text-4xl md:text-7xl lg:text-9xl font-black text-black uppercase tracking-tighter leading-[0.8] mb-6 sm:mb-8 lg:mb-12">
                        Return <br />
                        <span className="text-gray-200">Policy.</span>
                    </h1>
                    <p className="text-lg md:text-xl text-gray-400 font-medium leading-relaxed max-w-2xl">
                        All sales are final. Due to the nature of our research compounds, Novara Labs does not accept returns or issue refunds.
                    </p>
                    <div className="mt-6 text-xs font-bold tracking-widest text-gray-300 uppercase">
                        Last Updated — September 2026
                    </div>
                </div>
            </section>

            {/* Content Section */}
            <section className="bg-zinc-950 py-16 sm:py-24 lg:py-32 px-4 sm:px-6 lg:px-12 relative overflow-hidden">
                <div className="max-w-screen-xl mx-auto relative z-10">
                    <div className="space-y-12 lg:space-y-16">
                        {sections.map((section, index) => (
                            <div
                                key={index}
                                className="border-l-2 border-orange-500/20 pl-6 lg:pl-12 hover:border-orange-500/60 transition-colors duration-500"
                            >
                                <h2 className="text-lg lg:text-2xl font-black text-white uppercase tracking-tight mb-4 lg:mb-6">
                                    {section.title}
                                </h2>
                                <p className="text-white/40 text-sm lg:text-base font-medium leading-relaxed lg:leading-loose max-w-4xl">
                                    {section.content}
                                </p>
                            </div>
                        ))}
                    </div>
                </div>
                <div className="absolute top-0 right-0 w-[400px] lg:w-[800px] h-[400px] lg:h-[800px] bg-white/[0.02] blur-[100px] lg:blur-[150px] rounded-full pointer-events-none translate-x-1/2 -translate-y-1/2"></div>
                <div className="absolute bottom-0 left-0 w-[300px] lg:w-[600px] h-[300px] lg:h-[600px] bg-orange-500/[0.02] blur-[100px] lg:blur-[120px] rounded-full pointer-events-none -translate-x-1/2 translate-y-1/2"></div>
            </section>

            {/* Contact CTA */}
            <section className="py-16 sm:py-24 lg:py-32 px-4 sm:px-6 lg:px-12">
                <div className="max-w-screen-2xl mx-auto bg-gray-50 rounded-2xl p-6 sm:p-10 lg:p-24 text-center relative overflow-hidden group border border-gray-100">
                    <h2 className="text-2xl sm:text-3xl md:text-6xl font-black text-black uppercase tracking-tighter mb-6 sm:mb-8 leading-none relative z-10">
                        Have a <br />
                        <span className="text-gray-300">Question?</span>
                    </h2>
                    <p className="text-gray-500 mb-10 lg:mb-14 text-lg lg:text-xl max-w-xl mx-auto font-medium relative z-10">
                        Need help choosing the right product before you order? Our team is here to assist with any pre-purchase questions.
                    </p>
                    <a
                        href="/contact"
                        className="relative z-10 px-10 lg:px-16 py-4 lg:py-6 bg-orange-500 text-white rounded-xl font-black uppercase tracking-widest text-sm lg:text-lg hover:bg-orange-600 transition-colors shadow-2xl shadow-orange-500/10 inline-block"
                    >
                        Contact Us
                    </a>
                </div>
            </section>
        </div>
    );
};

export default ReturnPolicy;
