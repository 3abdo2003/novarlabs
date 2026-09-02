import React from 'react';

const Privacy: React.FC = () => {
    const sections = [
        {
            title: '1. Information We Collect',
            content: `When you interact with the Novara Labs website, we may collect certain personal information to process your orders and improve our services. This includes: your full name, email address, phone number, shipping and billing addresses, payment information (processed securely through third-party providers), and any communications you send to us. We also automatically collect technical data such as your IP address, browser type, operating system, referring URLs, pages visited, and timestamps of your interactions with our Site.`,
        },
        {
            title: '2. How We Use Your Information',
            content: `We use the information we collect for the following purposes: processing and fulfilling your orders, communicating with you about your account or transactions, providing customer support, sending transactional emails (order confirmations, shipping updates), improving our website, products, and services, detecting and preventing fraud or unauthorized activities, and complying with legal obligations. We do not sell, rent, or trade your personal information to third parties for marketing purposes.`,
        },
        {
            title: '3. Cookies & Tracking Technologies',
            content: `Our Site uses cookies and similar tracking technologies to enhance your browsing experience. Essential cookies are required for basic Site functionality such as maintaining your session and shopping cart. Analytics cookies help us understand how visitors interact with our Site so we can improve performance. You can manage your cookie preferences through your browser settings. Disabling certain cookies may affect the functionality of the Site.`,
        },
        {
            title: '4. Data Sharing & Third Parties',
            content: `We may share your personal information with trusted third-party service providers who assist us in operating our business. These include: payment processors for secure transaction handling, shipping carriers for order delivery, email service providers for transactional communications, and analytics providers for website performance monitoring. All third-party partners are contractually obligated to protect your data and use it only for the specific services they provide to us. We may also disclose information if required by law, regulation, or legal process.`,
        },
        {
            title: '5. Data Security',
            content: `We implement industry-standard security measures to protect your personal information from unauthorized access, alteration, disclosure, or destruction. These measures include SSL/TLS encryption for all data transmissions, PCI-DSS compliant payment processing, regular security audits and vulnerability assessments, restricted access to personal data on a need-to-know basis, and secure data storage with encryption at rest. While we take every reasonable precaution, no method of electronic transmission or storage is 100% secure. We cannot guarantee absolute security of your data.`,
        },
        {
            title: '6. Data Retention',
            content: `We retain your personal information for as long as necessary to fulfill the purposes outlined in this Privacy Policy, unless a longer retention period is required or permitted by law. Order-related data is retained for a minimum of 5 years for accounting and compliance purposes. Account data is retained for as long as your account remains active. You may request deletion of your account and associated data at any time by contacting our support team.`,
        },
        {
            title: '7. Your Rights (GDPR & Global)',
            content: `Depending on your jurisdiction, you may have the following rights regarding your personal data: the right to access and receive a copy of your personal data, the right to rectify inaccurate or incomplete information, the right to erasure ("right to be forgotten"), the right to restrict processing of your data, the right to data portability, and the right to object to processing. For EU/EEA residents, these rights are guaranteed under the General Data Protection Regulation (GDPR). To exercise any of these rights, please contact us at privacy@novaralabs.eu.`,
        },
        {
            title: '8. International Data Transfers',
            content: `Novara Labs is headquartered in Warsaw, Poland, within the European Economic Area (EEA). If you access our Site from outside the EEA, your information may be transferred to and processed in the EEA. We ensure that any international transfers of personal data comply with applicable data protection laws and are subject to appropriate safeguards, including Standard Contractual Clauses approved by the European Commission.`,
        },
        {
            title: '9. Children\'s Privacy',
            content: `Our Site and services are not directed to individuals under the age of 18. We do not knowingly collect personal information from minors. If we become aware that we have inadvertently collected data from a minor, we will take immediate steps to delete such information. If you believe a minor has provided us with personal information, please contact us immediately.`,
        },
        {
            title: '10. Changes to This Policy',
            content: `We reserve the right to update or modify this Privacy Policy at any time. When we make changes, we will update the "Last Updated" date at the top of this page and, where appropriate, notify you via email or through a prominent notice on our Site. We encourage you to review this Privacy Policy periodically to stay informed about how we protect your information.`,
        },
    ];

    return (
        <div className="bg-white min-h-screen">
            {/* Hero Section */}
            <section className="pt-28 sm:pt-32 lg:pt-48 px-4 sm:px-6 lg:px-12 pb-16 sm:pb-20 max-w-screen-2xl mx-auto">
                <div className="text-center lg:text-left">
                    <div className="text-[10px] font-black tracking-[0.4em] text-gray-300 uppercase mb-3 sm:mb-4 lg:mb-8">Legal</div>
                    <h1 className="text-3xl sm:text-4xl md:text-7xl lg:text-9xl font-black text-black uppercase tracking-tighter leading-[0.8] mb-6 sm:mb-8 lg:mb-12">
                        Privacy <br />
                        <span className="text-gray-200">Policy.</span>
                    </h1>
                    <p className="text-lg md:text-xl text-gray-400 font-medium leading-relaxed max-w-2xl">
                        Your privacy is fundamental to the trust we build with our research community. Learn how we collect, use, and protect your data.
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
                        Privacy <br />
                        <span className="text-gray-300">Concerns?</span>
                    </h2>
                    <p className="text-gray-500 mb-10 lg:mb-14 text-lg lg:text-xl max-w-xl mx-auto font-medium relative z-10">
                        If you have questions about your data or wish to exercise your privacy rights, our team is ready to assist.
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

export default Privacy;
